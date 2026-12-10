import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  integrationClients,
  outboxDeliveries,
  outboxEvents,
  storeSettings,
  webhookEndpoints,
} from "@/db/schema";
import {
  buildSignatureHeader,
  WEBHOOK_DELIVERY_ID_HEADER,
  WEBHOOK_EVENT_ID_HEADER,
  WEBHOOK_EVENT_TYPE_HEADER,
  WEBHOOK_SECRET_ROTATION_GRACE_MS,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from "@/lib/signature";
import { recordAudit, type Actor } from "@/server/audit";
import { getDb, getSql } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { logger } from "@/server/logger";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  OutboxDeliveryListQuery,
  OutboxEventReplayInput,
  type OutboxDeliveryShape,
} from "./schemas";

export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_BASE_BACKOFF_SECONDS = 30;
export const MAX_BACKOFF_SECONDS = 3600;
export const DELIVERY_LEASE_MS = 30_000;
export const DELIVERY_TIMEOUT_MS = 5_000;
export const BEST_EFFORT_TIMEOUT_MS = 3_000;

type DeliveryRow = typeof outboxDeliveries.$inferSelect;

export function toOutboxDeliveryDto(row: DeliveryRow): OutboxDeliveryShape {
  return {
    id: row.id,
    eventId: row.eventId,
    endpointId: row.endpointId,
    clientId: row.clientId,
    attempt: row.attempt,
    status: row.status,
    nextAttemptAt: row.nextAttemptAt.toISOString(),
    responseStatus: row.responseStatus,
    error: row.error,
    leasedUntil: row.leasedUntil?.toISOString() ?? null,
    deadLetteredAt: row.deadLetteredAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function resolveRetryConfig(raw: Record<string, unknown> | null | undefined): {
  maxAttempts: number;
  baseBackoffSeconds: number;
} {
  let maxAttempts = DEFAULT_MAX_ATTEMPTS;
  let baseBackoffSeconds = DEFAULT_BASE_BACKOFF_SECONDS;

  if (raw && typeof raw === "object") {
    const rawMax = raw.maxAttempts;
    if (typeof rawMax === "number" && Number.isInteger(rawMax) && rawMax >= 1 && rawMax <= 20) {
      maxAttempts = rawMax;
    }
    const rawBackoff = raw.baseBackoffSeconds;
    if (
      typeof rawBackoff === "number" &&
      Number.isInteger(rawBackoff) &&
      rawBackoff >= 1 &&
      rawBackoff <= 3600
    ) {
      baseBackoffSeconds = rawBackoff;
    }
  }

  return { maxAttempts, baseBackoffSeconds };
}

function truncateError(value: string): string {
  return value.length > 500 ? `${value.slice(0, 497)}...` : value;
}

export async function claimDueDeliveries(
  limit: number,
  now = new Date(),
): Promise<string[]> {
  const sqlClient = getSql();
  const leaseUntil = new Date(now.getTime() + DELIVERY_LEASE_MS);

  return sqlClient.begin(async (tx) => {
    const claimed = await tx<{ id: string }[]>`
      with picked as (
        select id
        from "outbox_deliveries"
        where "status" in ('PENDING', 'FAILED')
          and "next_attempt_at" <= ${now.toISOString()}::timestamptz
          and ("leased_until" is null or "leased_until" <= ${now.toISOString()}::timestamptz)
        order by "next_attempt_at" asc, "created_at" asc
        limit ${limit}
        for update skip locked
      )
      update "outbox_deliveries" as d
      set "leased_until" = ${leaseUntil.toISOString()}::timestamptz,
          "updated_at" = ${now.toISOString()}::timestamptz
      from picked
      where d.id = picked.id
      returning d.id
    `;
    return claimed.map((r) => r.id);
  });
}

async function claimSingleDeliveryIfDue(
  deliveryId: string,
  now = new Date(),
): Promise<boolean> {
  const leaseUntil = new Date(now.getTime() + DELIVERY_LEASE_MS);
  const rows = await getDb()
    .update(outboxDeliveries)
    .set({
      leasedUntil: leaseUntil,
      updatedAt: now,
    })
    .where(
      and(
        eq(outboxDeliveries.id, deliveryId),
        inArray(outboxDeliveries.status, ["PENDING", "FAILED"]),
        sql`(${outboxDeliveries.leasedUntil} IS NULL OR ${outboxDeliveries.leasedUntil} <= ${now.toISOString()}::timestamptz)`,
      ),
    )
    .returning({ id: outboxDeliveries.id });

  return rows.length > 0;
}

export async function deliverSingle(
  deliveryId: string,
  options: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    now?: Date;
  } = {},
): Promise<"delivered" | "failed" | "dead_lettered" | "skipped"> {
  const db = getDb();
  const now = options.now ?? new Date();
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DELIVERY_TIMEOUT_MS;

  const [record] = await db
    .select({
      delivery: outboxDeliveries,
      event: outboxEvents,
      endpoint: webhookEndpoints,
      client: integrationClients,
      retryConfig: storeSettings.webhookRetryConfig,
    })
    .from(outboxDeliveries)
    .innerJoin(outboxEvents, eq(outboxDeliveries.eventId, outboxEvents.id))
    .innerJoin(webhookEndpoints, eq(outboxDeliveries.endpointId, webhookEndpoints.id))
    .innerJoin(integrationClients, eq(outboxDeliveries.clientId, integrationClients.id))
    .leftJoin(storeSettings, eq(integrationClients.storeId, storeSettings.storeId))
    .where(eq(outboxDeliveries.id, deliveryId))
    .limit(1);

  if (!record) return "skipped";

  const { delivery, event, endpoint, client, retryConfig } = record;
  if (delivery.status === "DELIVERED" || delivery.status === "DEAD_LETTER") {
    return "skipped";
  }

  if (!endpoint.isActive || client.status !== "ACTIVE") {
    await db
      .update(outboxDeliveries)
      .set({
        status: "DEAD_LETTER",
        deadLetteredAt: now,
        leasedUntil: null,
        error: "Webhook endpoint or integration client is inactive.",
        updatedAt: now,
      })
      .where(eq(outboxDeliveries.id, deliveryId));
    return "dead_lettered";
  }

  const rawBody = JSON.stringify({
    id: event.id,
    publicationSeq: event.publicationSeq,
    type: event.eventType,
    version: event.version,
    occurredAt: event.occurredAt.toISOString(),
    storeId: event.storeId,
    data: event.payload,
  });

  const secrets = [endpoint.signingSecret];
  if (
    endpoint.previousSigningSecret &&
    endpoint.secretRotatedAt &&
    now.getTime() - endpoint.secretRotatedAt.getTime() <=
      WEBHOOK_SECRET_ROTATION_GRACE_MS
  ) {
    secrets.push(endpoint.previousSigningSecret);
  }

  const timestampSeconds = Math.floor(now.getTime() / 1000);
  const signatureHeader = buildSignatureHeader(rawBody, timestampSeconds, secrets);

  let responseStatus: number | null = null;
  let errorMessage: string | null = null;

  try {
    const response = await fetchImpl(endpoint.url, {
      method: "POST",
      headers: {
        "content-type": "application/json; charset=utf-8",
        "user-agent": "Invexa-Webhooks/1.0",
        [WEBHOOK_EVENT_ID_HEADER]: event.id,
        [WEBHOOK_EVENT_TYPE_HEADER]: event.eventType,
        [WEBHOOK_DELIVERY_ID_HEADER]: delivery.id,
        [WEBHOOK_TIMESTAMP_HEADER]: String(timestampSeconds),
        [WEBHOOK_SIGNATURE_HEADER]: signatureHeader,
      },
      body: rawBody,
      signal: AbortSignal.timeout(timeoutMs),
    });

    responseStatus = response.status;
    if (response.status >= 200 && response.status < 300) {
      await db
        .update(outboxDeliveries)
        .set({
          status: "DELIVERED",
          responseStatus,
          error: null,
          leasedUntil: null,
          updatedAt: now,
        })
        .where(eq(outboxDeliveries.id, deliveryId));
      return "delivered";
    }

    errorMessage = truncateError(`Webhook returned HTTP ${response.status}`);
  } catch (error) {
    errorMessage = truncateError(
      error instanceof Error ? error.message : String(error),
    );
  }

  const { maxAttempts, baseBackoffSeconds } = resolveRetryConfig(retryConfig);
  if (delivery.attempt >= maxAttempts) {
    await db
      .update(outboxDeliveries)
      .set({
        status: "DEAD_LETTER",
        responseStatus,
        error: errorMessage,
        leasedUntil: null,
        deadLetteredAt: now,
        updatedAt: now,
      })
      .where(eq(outboxDeliveries.id, deliveryId));
    return "dead_lettered";
  }

  const delaySeconds = Math.min(
    MAX_BACKOFF_SECONDS,
    baseBackoffSeconds * 2 ** (delivery.attempt - 1),
  );
  const nextAttemptAt = new Date(now.getTime() + delaySeconds * 1000);

  await db
    .update(outboxDeliveries)
    .set({
      status: "FAILED",
      attempt: delivery.attempt + 1,
      nextAttemptAt,
      responseStatus,
      error: errorMessage,
      leasedUntil: null,
      updatedAt: now,
    })
    .where(eq(outboxDeliveries.id, deliveryId));

  return "failed";
}

/**
 * Post-commit best-effort delivery attempt. Never throws so domain responses
 * succeed even when webhook receivers are offline or failing.
 */
export async function attemptDeliveriesBestEffort(
  deliveryIds: string[],
  options: { fetchImpl?: typeof fetch } = {},
): Promise<void> {
  if (deliveryIds.length === 0) return;

  for (const deliveryId of deliveryIds) {
    try {
      const claimed = await claimSingleDeliveryIfDue(deliveryId);
      if (!claimed) continue;
      await deliverSingle(deliveryId, {
        timeoutMs: BEST_EFFORT_TIMEOUT_MS,
        fetchImpl: options.fetchImpl,
      });
    } catch (error) {
      logger.warn("outbox.best_effort_delivery_failed", {
        deliveryId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

/**
 * Bounded outbox delivery processor invoked by `/api/internal/tick` (`outbox`).
 */
export async function processOutboxDeliveries(
  options: {
    limit?: number;
    deadlineMs?: number;
    now?: Date;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<{
  processed: number;
  failed: number;
  deadLettered: number;
  remaining: number;
}> {
  const limit = options.limit ?? 50;
  const now = options.now ?? new Date();
  const deadlineMs = options.deadlineMs;

  const claimedIds = await claimDueDeliveries(limit, now);

  let processed = 0;
  let failed = 0;
  let deadLettered = 0;

  for (const deliveryId of claimedIds) {
    if (deadlineMs !== undefined && Date.now() >= deadlineMs) {
      break;
    }
    try {
      const outcome = await deliverSingle(deliveryId, {
        fetchImpl: options.fetchImpl,
        timeoutMs: DELIVERY_TIMEOUT_MS,
        now,
      });
      if (outcome === "delivered") processed += 1;
      else if (outcome === "failed") failed += 1;
      else if (outcome === "dead_lettered") deadLettered += 1;
    } catch (error) {
      failed += 1;
      logger.error("outbox.tick_delivery_error", {
        deliveryId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const sqlClient = getSql();
  const remainingRows = await sqlClient<{ id: string }[]>`
    select id
    from "outbox_deliveries"
    where "status" in ('PENDING', 'FAILED')
      and "next_attempt_at" <= ${now.toISOString()}::timestamptz
      and ("leased_until" is null or "leased_until" <= ${now.toISOString()}::timestamptz)
    limit 1
  `;

  return {
    processed,
    failed,
    deadLettered,
    remaining: remainingRows.length > 0 ? 1 : 0,
  };
}

export async function listOutboxDeliveries(
  query: z.infer<typeof OutboxDeliveryListQuery>,
): Promise<{ data: OutboxDeliveryShape[]; nextCursor: string | null }> {
  const conditions: SQL[] = [];
  if (query.status) conditions.push(eq(outboxDeliveries.status, query.status));
  if (query.clientId) conditions.push(eq(outboxDeliveries.clientId, query.clientId));
  if (query.eventId) conditions.push(eq(outboxDeliveries.eventId, query.eventId));
  if (query.endpointId) conditions.push(eq(outboxDeliveries.endpointId, query.endpointId));
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${outboxDeliveries.createdAt}, ${outboxDeliveries.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await getDb()
    .select()
    .from(outboxDeliveries)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(outboxDeliveries.createdAt), desc(outboxDeliveries.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);

  return {
    data: page.map(toOutboxDeliveryDto),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

export async function replayOutboxEvent(
  actor: Actor,
  eventId: string,
  input: z.infer<typeof OutboxEventReplayInput> = {},
  options: { fetchImpl?: typeof fetch } = {},
): Promise<{ eventId: string; deliveries: OutboxDeliveryShape[] }> {
  const deliveryIds = await getDb().transaction(async (tx) => {
    const [event] = await tx
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.id, eventId))
      .limit(1);

    if (!event) {
      throw new AppError(
        404,
        ProblemCode.NOT_FOUND,
        "Outbox event not found",
        `No outbox event exists with id "${eventId}".`,
      );
    }

    const conditions: SQL[] = [
      eq(webhookEndpoints.isActive, true),
      eq(integrationClients.status, "ACTIVE"),
    ];
    if (input.clientId) {
      conditions.push(eq(integrationClients.id, input.clientId));
    } else if (event.storeId !== null) {
      conditions.push(eq(integrationClients.storeId, event.storeId));
    }

    const targets = await tx
      .select({
        endpointId: webhookEndpoints.id,
        clientId: webhookEndpoints.clientId,
      })
      .from(webhookEndpoints)
      .innerJoin(
        integrationClients,
        eq(webhookEndpoints.clientId, integrationClients.id),
      )
      .where(and(...conditions));

    if (targets.length === 0) {
      throw new AppError(
        409,
        ProblemCode.WEBHOOK_ENDPOINT_INACTIVE,
        "No active webhook endpoints",
        "No active webhook endpoints are configured to replay this event.",
      );
    }

    const now = new Date();
    const createdIds: string[] = [];

    for (const target of targets) {
      const [maxRow] = await tx
        .select({
          maxAttempt: sql<number>`coalesce(max(${outboxDeliveries.attempt}), 0)::int`,
        })
        .from(outboxDeliveries)
        .where(
          and(
            eq(outboxDeliveries.eventId, eventId),
            eq(outboxDeliveries.endpointId, target.endpointId),
          ),
        );

      const nextAttempt = (maxRow?.maxAttempt ?? 0) + 1;
      const [inserted] = await tx
        .insert(outboxDeliveries)
        .values({
          eventId,
          endpointId: target.endpointId,
          clientId: target.clientId,
          attempt: nextAttempt,
          status: "PENDING",
          nextAttemptAt: now,
        })
        .returning({ id: outboxDeliveries.id });

      createdIds.push(inserted!.id);
    }

    await recordAudit(tx, actor, {
      action: "outbox.event_replayed",
      entityType: "outbox_event",
      entityId: eventId,
      after: {
        eventId,
        clientId: input.clientId ?? null,
        deliveryIds: createdIds,
      },
    });

    return createdIds;
  });

  await attemptDeliveriesBestEffort(deliveryIds, options);

  const rows = await getDb()
    .select()
    .from(outboxDeliveries)
    .where(inArray(outboxDeliveries.id, deliveryIds))
    .orderBy(desc(outboxDeliveries.createdAt), desc(outboxDeliveries.id));

  return {
    eventId,
    deliveries: rows.map(toOutboxDeliveryDto),
  };
}

export async function replayOutboxDelivery(
  actor: Actor,
  deliveryId: string,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<OutboxDeliveryShape> {
  const newDeliveryId = await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(outboxDeliveries)
      .where(eq(outboxDeliveries.id, deliveryId))
      .limit(1);

    if (!existing) {
      throw new AppError(
        404,
        ProblemCode.NOT_FOUND,
        "Outbox delivery not found",
        `No outbox delivery exists with id "${deliveryId}".`,
      );
    }

    const [activeTarget] = await tx
      .select({
        endpointId: webhookEndpoints.id,
        clientId: webhookEndpoints.clientId,
      })
      .from(webhookEndpoints)
      .innerJoin(
        integrationClients,
        eq(webhookEndpoints.clientId, integrationClients.id),
      )
      .where(
        and(
          eq(webhookEndpoints.clientId, existing.clientId),
          eq(webhookEndpoints.isActive, true),
          eq(integrationClients.status, "ACTIVE"),
        ),
      )
      .limit(1);

    if (!activeTarget) {
      throw new AppError(
        409,
        ProblemCode.WEBHOOK_ENDPOINT_INACTIVE,
        "Webhook endpoint inactive",
        "The integration client or its webhook endpoint is not active.",
      );
    }

    const [maxRow] = await tx
      .select({
        maxAttempt: sql<number>`coalesce(max(${outboxDeliveries.attempt}), 0)::int`,
      })
      .from(outboxDeliveries)
      .where(
        and(
          eq(outboxDeliveries.eventId, existing.eventId),
          eq(outboxDeliveries.endpointId, activeTarget.endpointId),
        ),
      );

    const nextAttempt = (maxRow?.maxAttempt ?? 0) + 1;
    const now = new Date();

    const [inserted] = await tx
      .insert(outboxDeliveries)
      .values({
        eventId: existing.eventId,
        endpointId: activeTarget.endpointId,
        clientId: activeTarget.clientId,
        attempt: nextAttempt,
        status: "PENDING",
        nextAttemptAt: now,
      })
      .returning({ id: outboxDeliveries.id });

    await recordAudit(tx, actor, {
      action: "outbox.delivery_replayed",
      entityType: "outbox_delivery",
      entityId: deliveryId,
      after: {
        replayedFromDeliveryId: deliveryId,
        newDeliveryId: inserted!.id,
        eventId: existing.eventId,
        attempt: nextAttempt,
      },
    });

    return inserted!.id;
  });

  await attemptDeliveriesBestEffort([newDeliveryId], options);

  const [row] = await getDb()
    .select()
    .from(outboxDeliveries)
    .where(eq(outboxDeliveries.id, newDeliveryId))
    .limit(1);

  return toOutboxDeliveryDto(row!);
}
