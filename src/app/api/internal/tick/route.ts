import { z } from "zod";
import { reconcileInventory } from "@/modules/inventory/reconciliation";
import { processOutboxDeliveries } from "@/modules/outbox/delivery";
import { sweepExpiredReservations } from "@/modules/reservations/expiry";
import { emitAlert } from "@/server/alerts";
import { getSql } from "@/server/db";
import { getEnv } from "@/server/env";
import { getRequestId, problemResponse, ProblemCode } from "@/server/errors";
import { jsonResponse, timingSafeEqual } from "@/server/http";
import { logger } from "@/server/logger";

const CATEGORIES = ["expiries", "outbox", "reconciliation", "cleanup"] as const;
type Category = (typeof CATEGORIES)[number];

const TickBody = z
  .object({
    categories: z.array(z.enum(CATEGORIES)).min(1).max(CATEGORIES.length).optional(),
  })
  .strict();

interface TickResult {
  processed: number;
  failed: number;
  deadLettered: number;
  remaining: number;
}

function unauthorized(requestId: string) {
  return problemResponse(401, ProblemCode.UNAUTHORIZED, "Unauthorized", {
    detail: "Invalid or missing internal bearer token.",
    instance: "/api/internal/tick",
    requestId,
  });
}

function isAuthorizedTick(request: Request): boolean {
  const env = getEnv();
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1] ?? "";
  return Boolean(env.CRON_SECRET && token && timingSafeEqual(token, env.CRON_SECRET));
}

async function runCategory(category: Category): Promise<TickResult> {
  const sql = getSql();

  switch (category) {
    case "cleanup": {
      const idempotency = await sql<{ count: number }[]>`
        with deleted as (
          delete from "idempotency_keys" where "expires_at" < now() returning 1
        )
        select count(*)::int as count from deleted
      `;
      const rateLimits = await sql<{ count: number }[]>`
        with deleted as (
          delete from "rate_limit_counters"
          where "window_start" < now() - interval '1 day'
          returning 1
        )
        select count(*)::int as count from deleted
      `;
      const processed = (idempotency[0]?.count ?? 0) + (rateLimits[0]?.count ?? 0);
      return { processed, failed: 0, deadLettered: 0, remaining: 0 };
    }
    case "reconciliation": {
      // Report-only (D-007): scan pools within the time budget and log drift.
      const env = getEnv();
      const deadline = Date.now() + env.TICK_MAX_DURATION_MS / 2;
      let processed = 0;
      let driftCount = 0;
      let cursor: string | undefined;
      do {
        const report = await reconcileInventory({ limit: 200, cursor });
        processed += report.checkedPools;
        driftCount += report.drift.length;
        for (const drift of report.drift) {
          logger.warn("inventory.drift_detected", { ...drift });
        }
        cursor = report.nextCursor ?? undefined;
      } while (cursor && Date.now() < deadline);
      if (driftCount > 0) {
        logger.warn("inventory.reconciliation_drift", { pools: processed, drift: driftCount });
        await emitAlert({
          code: "INVENTORY_DRIFT_DETECTED",
          severity: "critical",
          message: `Inventory reconciliation detected ${driftCount} drift item(s) across ${processed} pool(s).`,
          value: driftCount,
          threshold: 1,
          context: { pools: processed },
        });
      }
      return { processed, failed: driftCount, deadLettered: 0, remaining: cursor ? 1 : 0 };
    }
    case "expiries": {
      const env = getEnv();
      const result = await sweepExpiredReservations({
        limit: 50,
        deadlineMs: Date.now() + env.TICK_MAX_DURATION_MS / 2,
      });
      return {
        processed: result.processed,
        failed: result.failed,
        deadLettered: 0,
        remaining: result.remaining,
      };
    }
    case "outbox": {
      const env = getEnv();
      const result = await processOutboxDeliveries({
        limit: env.TICK_MAX_JOBS,
        deadlineMs: Date.now() + env.TICK_MAX_DURATION_MS / 2,
      });
      if (result.deadLettered > 0) {
        await emitAlert({
          code: "OUTBOX_DEAD_LETTERS",
          severity: "critical",
          message: `Outbox worker dead-lettered ${result.deadLettered} delivery attempt(s).`,
          value: result.deadLettered,
          threshold: 1,
        });
      }
      return result;
    }
    default: {
      const exhaustive: never = category;
      throw new Error(`unhandled tick category: ${String(exhaustive)}`);
    }
  }
}

async function runTick(
  request: Request,
  categories: Category[],
  requestId: string,
  startedAt: number,
): Promise<Response> {
  const env = getEnv();

  let processed = 0;
  let failed = 0;
  let deadLettered = 0;
  let remaining = 0;

  for (const category of categories) {
    if (Date.now() - startedAt >= env.TICK_MAX_DURATION_MS) break;
    try {
      const result = await runCategory(category);
      processed += result.processed;
      failed += result.failed;
      deadLettered += result.deadLettered;
      remaining += result.remaining;
    } catch (error) {
      failed += 1;
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error("tick.category_failed", {
        requestId,
        category,
        error: errorMessage,
      });
      await emitAlert({
        code: "TICK_CATEGORY_FAILED",
        severity: "critical",
        message: `Internal tick category "${category}" failed: ${errorMessage}`,
        context: { requestId, category },
      });
    }
  }

  const durationMs = Date.now() - startedAt;
  logger.info("tick.completed", {
    requestId,
    method: request.method,
    categories,
    processed,
    failed,
    deadLettered,
    remaining,
    durationMs,
  });

  return jsonResponse(
    {
      processed,
      failed,
      deadLettered,
      remaining,
      durationMs,
    },
    { requestId, headers: { "cache-control": "no-store" } },
  );
}

/**
 * GET /api/internal/tick - Vercel Cron invocation entrypoint.
 * Authenticated with `Authorization: Bearer $CRON_SECRET` only.
 */
export async function GET(request: Request) {
  const requestId = getRequestId(request);
  const startedAt = Date.now();

  if (!isAuthorizedTick(request)) {
    return unauthorized(requestId);
  }

  return runTick(request, [...CATEGORIES], requestId, startedAt);
}

/**
 * POST /api/internal/tick - bounded background work dispatcher.
 * Authenticated with `Authorization: Bearer $CRON_SECRET` only.
 */
export async function POST(request: Request) {
  const requestId = getRequestId(request);
  const startedAt = Date.now();

  if (!isAuthorizedTick(request)) {
    // Always 401 without leaking whether the secret is configured.
    return unauthorized(requestId);
  }

  let categories: Category[] = [...CATEGORIES];
  const raw = await request.text();
  if (raw.trim().length > 0) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return problemResponse(400, ProblemCode.BAD_REQUEST, "Invalid request body", {
        detail: "Body must be valid JSON.",
        instance: "/api/internal/tick",
        requestId,
      });
    }
    const parsed = TickBody.safeParse(parsedJson);
    if (!parsed.success) {
      return problemResponse(400, ProblemCode.VALIDATION_FAILED, "Invalid request body", {
        detail: "Body does not match the tick contract.",
        errors: parsed.error.issues,
        instance: "/api/internal/tick",
        requestId,
      });
    }
    if (parsed.data.categories) {
      categories = parsed.data.categories;
    }
  }

  return runTick(request, categories, requestId, startedAt);
}
