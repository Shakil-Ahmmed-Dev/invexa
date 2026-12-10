import { and, asc, eq, inArray, isNotNull, lte, sql } from "drizzle-orm";
import {
  reservationEvents,
  reservationItems,
  reservations,
  stockPools,
} from "@/db/schema";
import { formatQuantity } from "@/lib/quantity";
import { lockPool, q } from "@/modules/inventory/stock";
import { attemptDeliveriesBestEffort } from "@/modules/outbox/delivery";
import { emitOutboxEvent } from "@/modules/outbox/events";
import { recordAudit, SYSTEM_ACTOR } from "@/server/audit";
import { getDb, type Executor } from "@/server/db";
import { logger } from "@/server/logger";

export type ReservationRow = typeof reservations.$inferSelect;

const OPEN_STATUSES = ["ACTIVE", "PARTIALLY_FULFILLED"] as const;

export function isDueForExpiry(
  reservation: { status: string; expiresAt: Date | null },
  now: Date,
): boolean {
  return (
    (reservation.status === "ACTIVE" ||
      reservation.status === "PARTIALLY_FULFILLED") &&
    reservation.expiresAt !== null &&
    reservation.expiresAt.getTime() <= now.getTime()
  );
}

/**
 * Expire a reservation whose row is already locked `FOR UPDATE` inside `tx`.
 * Shared by both lazy expiry and the background tick sweeper (D-008).
 */
export async function expireLockedReservation(
  tx: Executor,
  reservation: ReservationRow,
  now: Date,
): Promise<string[]> {
  const items = await tx
    .select()
    .from(reservationItems)
    .where(eq(reservationItems.reservationId, reservation.id))
    .orderBy(asc(reservationItems.variantId));

  for (const item of items) {
    const requested = q(item.requestedQuantity);
    const fulfilled = q(item.fulfilledQuantity);
    const released = q(item.releasedQuantity);
    const remaining = requested.minus(fulfilled).minus(released);

    if (remaining.lte(0)) {
      continue;
    }

    const pool = await lockPool(tx, item.variantId);
    const reservedBefore = q(pool.reservedQuantity);
    const reservedAfter = reservedBefore.minus(remaining);

    await tx
      .update(stockPools)
      .set({
        reservedQuantity: formatQuantity(reservedAfter),
        updatedAt: now,
      })
      .where(eq(stockPools.variantId, item.variantId));

    await tx.insert(reservationEvents).values({
      reservationItemId: item.id,
      eventType: "EXPIRED",
      quantity: formatQuantity(remaining),
      reservedBefore: formatQuantity(reservedBefore),
      reservedAfter: formatQuantity(reservedAfter),
      relatedStockMovementId: null,
      sourceType: "expiry",
      sourceId: reservation.id,
      actorId: SYSTEM_ACTOR.userId,
    });

    await tx
      .update(reservationItems)
      .set({
        releasedQuantity: formatQuantity(released.plus(remaining)),
        status: "EXPIRED",
        updatedAt: now,
      })
      .where(eq(reservationItems.id, item.id));
  }

  await tx
    .update(reservations)
    .set({ status: "EXPIRED", updatedAt: now })
    .where(eq(reservations.id, reservation.id));

  await recordAudit(tx, SYSTEM_ACTOR, {
    action: "reservation.expired",
    entityType: "reservation",
    entityId: reservation.id,
    before: { status: reservation.status },
    after: { status: "EXPIRED" },
  });

  const outbox = await emitOutboxEvent(tx, {
    eventType: "reservation.expired",
    storeId: reservation.storeId,
    payload: {
      reservationId: reservation.id,
      storeId: reservation.storeId,
      externalOrderId: reservation.externalOrderId,
    },
    occurredAt: now,
  });

  return outbox.deliveryIds;
}

/**
 * Attempt to expire a single reservation in its own transaction. Returns `true`
 * if this call transitioned it to `EXPIRED`, `false` if already closed/not due.
 */
export async function expireReservationById(
  reservationId: string,
  now = new Date(),
): Promise<boolean> {
  const deliveryIds = await getDb().transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(reservations)
      .where(eq(reservations.id, reservationId))
      .for("update");

    if (!row || !isDueForExpiry(row, now)) {
      return null;
    }

    return expireLockedReservation(tx, row, now);
  });

  if (deliveryIds === null) {
    return false;
  }

  await attemptDeliveriesBestEffort(deliveryIds);
  return true;
}

/** Lazily expire open reservations touching any of `variantIds`. */
export async function expireDueForVariants(
  variantIds: string[],
  now = new Date(),
): Promise<number> {
  if (variantIds.length === 0) return 0;

  const rows = await getDb()
    .select({
      id: reservations.id,
      expiresAt: sql<Date>`min(${reservations.expiresAt})`,
    })
    .from(reservations)
    .innerJoin(
      reservationItems,
      eq(reservationItems.reservationId, reservations.id),
    )
    .where(
      and(
        inArray(reservationItems.variantId, variantIds),
        inArray(reservations.status, [...OPEN_STATUSES]),
        isNotNull(reservations.expiresAt),
        lte(reservations.expiresAt, now),
      ),
    )
    .groupBy(reservations.id)
    .orderBy(asc(sql`min(${reservations.expiresAt})`));

  let count = 0;
  for (const row of rows) {
    if (await expireReservationById(row.id, now)) {
      count += 1;
    }
  }
  return count;
}

/** Lazily expire open reservations for a store. */
export async function expireDueForStore(
  storeId: string,
  now = new Date(),
  limit = 100,
): Promise<number> {
  const rows = await getDb()
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        eq(reservations.storeId, storeId),
        inArray(reservations.status, [...OPEN_STATUSES]),
        isNotNull(reservations.expiresAt),
        lte(reservations.expiresAt, now),
      ),
    )
    .orderBy(asc(reservations.expiresAt))
    .limit(limit);

  let count = 0;
  for (const row of rows) {
    if (await expireReservationById(row.id, now)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Bounded expiry sweeper invoked by `/api/internal/tick` (`expiries`).
 * Uses `reservations_open_expiry_idx` to scan only open expiring rows.
 */
export async function sweepExpiredReservations(
  options: { limit?: number; deadlineMs?: number; now?: Date } = {},
): Promise<{ processed: number; failed: number; remaining: number }> {
  const limit = options.limit ?? 50;
  const now = options.now ?? new Date();
  const deadlineMs = options.deadlineMs;

  const rows = await getDb()
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        inArray(reservations.status, [...OPEN_STATUSES]),
        isNotNull(reservations.expiresAt),
        lte(reservations.expiresAt, now),
      ),
    )
    .orderBy(asc(reservations.expiresAt))
    .limit(limit + 1);

  const batch = rows.slice(0, limit);
  let processed = 0;
  let failed = 0;
  let attempted = 0;

  for (const row of batch) {
    if (deadlineMs !== undefined && Date.now() >= deadlineMs) {
      break;
    }
    attempted += 1;
    try {
      if (await expireReservationById(row.id, now)) {
        processed += 1;
      }
    } catch (error) {
      failed += 1;
      logger.error("reservation.expiry_failed", {
        reservationId: row.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const remaining = rows.length > limit || attempted < batch.length ? 1 : 0;
  return { processed, failed, remaining };
}
