import { and, asc, eq, gt, isNull, or, sql, type SQL } from "drizzle-orm";
import { ulid } from "ulid";
import { z } from "zod";
import {
  integrationClients,
  outboxDeliveries,
  outboxEvents,
  webhookEndpoints,
} from "@/db/schema";
import { getDb, type Executor } from "@/server/db";
import { decodeEventCursor, encodeEventCursor } from "./cursor";
import {
  AdminOutboxEventFeedQuery,
  OutboxEventFeedQuery,
  type OutboxEventShape,
} from "./schemas";

type OutboxEventRow = typeof outboxEvents.$inferSelect;

export function toOutboxEventDto(row: OutboxEventRow): OutboxEventShape {
  return {
    id: row.id,
    publicationSeq: row.publicationSeq,
    eventType: row.eventType,
    version: row.version,
    occurredAt: row.occurredAt.toISOString(),
    storeId: row.storeId,
    payload: row.payload,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Emit an immutable outbox event and enqueue PENDING delivery rows for all
 * matching active webhook endpoints inside the caller's transaction.
 */
export async function emitOutboxEvent(
  tx: Executor,
  input: {
    eventType: string;
    storeId: string | null;
    payload: Record<string, unknown>;
    occurredAt?: Date;
  },
): Promise<{ event: OutboxEventRow; deliveryIds: string[] }> {
  const occurredAt = input.occurredAt ?? new Date();
  const [event] = await tx
    .insert(outboxEvents)
    .values({
      id: ulid(),
      eventType: input.eventType,
      version: 1,
      occurredAt,
      storeId: input.storeId,
      payload: input.payload,
    })
    .returning();

  const targetConditions: SQL[] = [
    eq(webhookEndpoints.isActive, true),
    eq(integrationClients.status, "ACTIVE"),
  ];
  if (input.storeId !== null) {
    targetConditions.push(eq(integrationClients.storeId, input.storeId));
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
    .where(and(...targetConditions));

  if (targets.length === 0) {
    return { event: event!, deliveryIds: [] };
  }

  const insertedDeliveries = await tx
    .insert(outboxDeliveries)
    .values(
      targets.map((target) => ({
        eventId: event!.id,
        endpointId: target.endpointId,
        clientId: target.clientId,
        attempt: 1,
        status: "PENDING" as const,
        nextAttemptAt: occurredAt,
      })),
    )
    .returning({ id: outboxDeliveries.id });

  return {
    event: event!,
    deliveryIds: insertedDeliveries.map((d) => d.id),
  };
}

/**
 * Commit-safe event pull feed query.
 * Uses `xmin < pg_snapshot_xmin(pg_current_snapshot())` so an earlier in-flight
 * transaction holding a lower `publication_seq` cannot be skipped silently by a
 * concurrent reader before it commits.
 */
async function queryEventFeed(options: {
  storeId?: string;
  includeGlobal: boolean;
  eventType?: string;
  cursor?: string;
  limit: number;
}): Promise<{ data: OutboxEventShape[]; nextCursor: string | null; hasMore: boolean }> {
  const afterSeq = options.cursor ? decodeEventCursor(options.cursor) : undefined;

  const conditions: SQL[] = [
    sql`"outbox_events"."xmin"::text::bigint < (pg_snapshot_xmin(pg_current_snapshot())::text::bigint % 4294967296)`,
  ];

  if (options.storeId) {
    if (options.includeGlobal) {
      conditions.push(
        or(eq(outboxEvents.storeId, options.storeId), isNull(outboxEvents.storeId))!,
      );
    } else {
      conditions.push(eq(outboxEvents.storeId, options.storeId));
    }
  }

  if (afterSeq !== undefined) {
    conditions.push(gt(outboxEvents.publicationSeq, afterSeq));
  }

  if (options.eventType) {
    conditions.push(eq(outboxEvents.eventType, options.eventType));
  }

  const rows = await getDb()
    .select()
    .from(outboxEvents)
    .where(and(...conditions))
    .orderBy(asc(outboxEvents.publicationSeq))
    .limit(options.limit + 1);

  const hasMore = rows.length > options.limit;
  const page = rows.slice(0, options.limit);
  const last = page.at(-1);

  return {
    data: page.map(toOutboxEventDto),
    nextCursor: last
      ? encodeEventCursor(last.publicationSeq)
      : (options.cursor ?? null),
    hasMore,
  };
}

export async function listIntegrationEvents(
  storeId: string,
  query: z.infer<typeof OutboxEventFeedQuery>,
): Promise<{ data: OutboxEventShape[]; nextCursor: string | null; hasMore: boolean }> {
  return queryEventFeed({
    storeId,
    includeGlobal: true,
    eventType: query.eventType,
    cursor: query.cursor,
    limit: query.limit,
  });
}

export async function listAdminOutboxEvents(
  query: z.infer<typeof AdminOutboxEventFeedQuery>,
): Promise<{ data: OutboxEventShape[]; nextCursor: string | null; hasMore: boolean }> {
  return queryEventFeed({
    storeId: query.storeId,
    includeGlobal: false,
    eventType: query.eventType,
    cursor: query.cursor,
    limit: query.limit,
  });
}
