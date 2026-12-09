import { z } from "zod";
import { reconcileInventory } from "@/modules/inventory/reconciliation";
import { processOutboxDeliveries } from "@/modules/outbox/delivery";
import { sweepExpiredReservations } from "@/modules/reservations/expiry";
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

/**
 * Category handlers. Phase 1 implements `cleanup`; the remaining categories are
 * placeholders until their domains are built (reservations, outbox, recon).
 */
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
      return processOutboxDeliveries({
        limit: env.TICK_MAX_JOBS,
        deadlineMs: Date.now() + env.TICK_MAX_DURATION_MS / 2,
      });
    }
    default: {
      const exhaustive: never = category;
      throw new Error(`unhandled tick category: ${String(exhaustive)}`);
    }
  }
}

/**
 * POST /api/internal/tick - bounded background work dispatcher.
 * Authenticated with `Authorization: Bearer $CRON_SECRET` only.
 */
export async function POST(request: Request) {
  const requestId = getRequestId(request);
  const env = getEnv();
  const startedAt = Date.now();

  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1] ?? "";
  if (!env.CRON_SECRET || !token || !timingSafeEqual(token, env.CRON_SECRET)) {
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
      logger.error("tick.category_failed", {
        requestId,
        category,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return jsonResponse(
    {
      processed,
      failed,
      deadLettered,
      remaining,
      durationMs: Date.now() - startedAt,
    },
    { requestId },
  );
}

