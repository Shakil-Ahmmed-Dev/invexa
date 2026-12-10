import Decimal from "decimal.js";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  products,
  productVariants,
  reservationEvents,
  reservationFulfillmentItems,
  reservationFulfillments,
  reservationItems,
  reservations,
  stockPools,
  storeProducts,
  stores,
  storeSettings,
} from "@/db/schema";
import { formatQuantity, parseQuantity } from "@/lib/quantity";
import {
  assertWithinRange,
  insertMovement,
  insufficientStock,
  lockPool,
  lockWarehouseStock,
  q,
  setWarehouseStock,
  shareWarehouse,
  sumWarehouseStock,
} from "@/modules/inventory/stock";
import { attemptDeliveriesBestEffort } from "@/modules/outbox/delivery";
import { emitOutboxEvent } from "@/modules/outbox/events";
import { assertStoreWarehouseAccess } from "@/modules/stores/warehouses";
import { recordAudit, type Actor } from "@/server/audit";
import { isUniqueViolation } from "@/server/db-errors";
import { getDb, type Executor } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  expireDueForStore,
  expireDueForVariants,
  expireLockedReservation,
  expireReservationById,
  isDueForExpiry,
  type ReservationRow,
} from "./expiry";
import {
  FulfillmentResult,
  ReservationListQuery,
  type FulfillmentShape,
  type ReservationCancelInput,
  type ReservationCreateInput,
  type ReservationFulfillInput,
  type ReservationShape,
} from "./schemas";

type ReservationItemRow = typeof reservationItems.$inferSelect;
type FulfillmentRow = typeof reservationFulfillments.$inferSelect;
type FulfillmentItemRow = typeof reservationFulfillmentItems.$inferSelect;
type FulfillmentResultShape = z.infer<typeof FulfillmentResult>;

function toReservationItemDto(row: ReservationItemRow) {
  const requested = q(row.requestedQuantity);
  const fulfilled = q(row.fulfilledQuantity);
  const released = q(row.releasedQuantity);
  const remaining = requested.minus(fulfilled).minus(released);
  return {
    id: row.id,
    variantId: row.variantId,
    requestedQuantity: formatQuantity(requested),
    fulfilledQuantity: formatQuantity(fulfilled),
    releasedQuantity: formatQuantity(released),
    remainingQuantity: formatQuantity(remaining),
    status: row.status,
  };
}

function toReservationDto(
  row: ReservationRow,
  items: ReservationItemRow[],
): ReservationShape {
  return {
    id: row.id,
    storeId: row.storeId,
    externalOrderId: row.externalOrderId,
    status: row.status,
    policyType: row.policyType,
    ttlSeconds: row.ttlSeconds,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    requestedAt: row.requestedAt.toISOString(),
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    items: items.map(toReservationItemDto),
  };
}

function toFulfillmentDto(
  row: FulfillmentRow,
  items: FulfillmentItemRow[],
  movementByItemId: Map<string, string>,
): FulfillmentShape {
  return {
    id: row.id,
    reservationId: row.reservationId,
    externalReference: row.externalReference,
    warehouseId: row.warehouseId,
    fulfilledAt: row.fulfilledAt.toISOString(),
    actorId: row.actorId,
    items: items.map((item) => ({
      reservationItemId: item.reservationItemId,
      variantId: item.variantId,
      quantity: formatQuantity(q(item.quantity)),
      stockMovementId: movementByItemId.get(item.reservationItemId) ?? "",
    })),
  };
}

function reservationNotFound(): AppError {
  return new AppError(
    404,
    ProblemCode.NOT_FOUND,
    "Reservation not found",
    "No reservation exists with that id for this store.",
  );
}

function reservationExpiredError(): AppError {
  return new AppError(
    409,
    ProblemCode.RESERVATION_EXPIRED,
    "Reservation expired",
    "The reservation has expired and its remaining stock has been released.",
  );
}

function sortItems<T extends { variantId: string; quantity: string }>(
  items: T[],
): Array<T & { qty: Decimal }> {
  return [...items]
    .map((item) => ({ ...item, qty: parseQuantity(item.quantity) }))
    .sort((a, b) => a.variantId.localeCompare(b.variantId));
}

function itemsMatch(
  left: Array<{ variantId: string; quantity: string }>,
  right: Array<{ variantId: string; quantity: string }>,
): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (
      left[i]!.variantId !== right[i]!.variantId ||
      left[i]!.quantity !== right[i]!.quantity
    ) {
      return false;
    }
  }
  return true;
}

async function loadReservationItems(
  executor: Executor,
  reservationId: string,
): Promise<ReservationItemRow[]> {
  return executor
    .select()
    .from(reservationItems)
    .where(eq(reservationItems.reservationId, reservationId))
    .orderBy(asc(reservationItems.variantId));
}

async function replayExistingReservation(
  executor: Executor,
  storeId: string,
  externalOrderId: string,
  expectedItems: Array<{ variantId: string; quantity: string }>,
): Promise<ReservationShape> {
  const [existing] = await executor
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.storeId, storeId),
        eq(reservations.externalOrderId, externalOrderId),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new AppError(
      409,
      ProblemCode.CONFLICT,
      "Reservation conflict",
      `A reservation for external order "${externalOrderId}" already exists.`,
    );
  }

  const existingItems = await loadReservationItems(executor, existing.id);
  const existingPairs = existingItems.map((item) => ({
    variantId: item.variantId,
    quantity: formatQuantity(q(item.requestedQuantity)),
  }));

  if (!itemsMatch(existingPairs, expectedItems)) {
    throw new AppError(
      409,
      ProblemCode.CONFLICT,
      "Reservation conflict",
      `External order "${externalOrderId}" is already reserved with different items or quantities.`,
    );
  }

  return toReservationDto(existing, existingItems);
}

async function buildFulfillmentReplay(
  executor: Executor,
  fulfillment: FulfillmentRow,
  reservation: ReservationRow,
  expectedWarehouseId: string | null,
  expectedItems: Array<{ variantId: string; quantity: string }>,
): Promise<FulfillmentResultShape> {
  if (fulfillment.reservationId !== reservation.id) {
    throw new AppError(
      409,
      ProblemCode.CONFLICT,
      "Fulfillment reference conflict",
      `External reference "${fulfillment.externalReference}" was already used for another reservation.`,
    );
  }

  const existingItems = await executor
    .select()
    .from(reservationFulfillmentItems)
    .where(eq(reservationFulfillmentItems.fulfillmentId, fulfillment.id))
    .orderBy(asc(reservationFulfillmentItems.variantId));

  const existingPairs = existingItems.map((item) => ({
    variantId: item.variantId,
    quantity: formatQuantity(q(item.quantity)),
  }));

  if (
    (fulfillment.warehouseId ?? null) !== expectedWarehouseId ||
    !itemsMatch(existingPairs, expectedItems)
  ) {
    throw new AppError(
      409,
      ProblemCode.CONFLICT,
      "Fulfillment reference conflict",
      `External reference "${fulfillment.externalReference}" was already used with a different payload.`,
    );
  }

  const events = await executor
    .select({
      reservationItemId: reservationEvents.reservationItemId,
      relatedStockMovementId: reservationEvents.relatedStockMovementId,
    })
    .from(reservationEvents)
    .where(
      and(
        eq(reservationEvents.sourceType, "fulfillment"),
        eq(reservationEvents.sourceId, fulfillment.id),
        eq(reservationEvents.eventType, "FULFILLED"),
      ),
    );

  const movementByItemId = new Map<string, string>();
  for (const ev of events) {
    if (ev.relatedStockMovementId) {
      movementByItemId.set(ev.reservationItemId, ev.relatedStockMovementId);
    }
  }

  const resItems = await loadReservationItems(executor, reservation.id);
  return {
    fulfillment: toFulfillmentDto(fulfillment, existingItems, movementByItemId),
    reservation: toReservationDto(reservation, resItems),
  };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

export async function listReservations(
  storeId: string,
  query: z.infer<typeof ReservationListQuery>,
): Promise<{ data: ReservationShape[]; nextCursor: string | null }> {
  await expireDueForStore(storeId);

  const conditions: SQL[] = [eq(reservations.storeId, storeId)];
  if (query.status) conditions.push(eq(reservations.status, query.status));
  if (query.externalOrderId) {
    conditions.push(eq(reservations.externalOrderId, query.externalOrderId));
  }
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${reservations.createdAt}, ${reservations.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const db = getDb();
  const rows = await db
    .select()
    .from(reservations)
    .where(and(...conditions))
    .orderBy(desc(reservations.createdAt), desc(reservations.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const itemsByReservation = new Map<string, ReservationItemRow[]>();

  if (page.length > 0) {
    const allItems = await db
      .select()
      .from(reservationItems)
      .where(
        inArray(
          reservationItems.reservationId,
          page.map((row) => row.id),
        ),
      )
      .orderBy(asc(reservationItems.variantId));

    for (const item of allItems) {
      const bucket = itemsByReservation.get(item.reservationId);
      if (bucket) bucket.push(item);
      else itemsByReservation.set(item.reservationId, [item]);
    }
  }

  const last = page.at(-1);
  return {
    data: page.map((row) =>
      toReservationDto(row, itemsByReservation.get(row.id) ?? []),
    ),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

export async function getReservation(
  storeId: string,
  reservationId: string,
): Promise<ReservationShape> {
  const db = getDb();
  let [row] = await db
    .select()
    .from(reservations)
    .where(
      and(eq(reservations.id, reservationId), eq(reservations.storeId, storeId)),
    )
    .limit(1);

  if (!row) throw reservationNotFound();

  if (isDueForExpiry(row, new Date())) {
    await expireReservationById(row.id);
    const [reloaded] = await db
      .select()
      .from(reservations)
      .where(
        and(eq(reservations.id, reservationId), eq(reservations.storeId, storeId)),
      )
      .limit(1);
    if (!reloaded) throw reservationNotFound();
    row = reloaded;
  }

  const items = await loadReservationItems(db, row.id);
  return toReservationDto(row, items);
}

/* -------------------------------------------------------------------------- */
/* Create                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Create an order-bound reservation atomically (all-or-nothing, D-008).
 * Idempotent by `(storeId, externalOrderId)`: identical items replay with
 * `created: false`; differing items return `409 CONFLICT`.
 */
export async function createReservation(
  actor: Actor,
  storeId: string,
  input: ReservationCreateInput,
): Promise<{ reservation: ReservationShape; created: boolean }> {
  const sorted = sortItems(input.items);
  const variantIds = sorted.map((item) => item.variantId);
  const expectedPairs = sorted.map((item) => ({
    variantId: item.variantId,
    quantity: formatQuantity(item.qty),
  }));

  // Lazily expire due reservations on these variants before locking pools.
  await expireDueForVariants(variantIds);

  let outcome: {
    reservation: ReservationShape;
    created: boolean;
    deliveryIds: string[];
  };

  try {
    outcome = await getDb().transaction(async (tx) => {
      const [store] = await tx
        .select()
        .from(stores)
        .where(eq(stores.id, storeId))
        .for("share");
      if (!store) {
        throw new AppError(
          404,
          ProblemCode.NOT_FOUND,
          "Store not found",
          "No store with that id is visible to this user.",
        );
      }
      if (store.status === "ARCHIVED") {
        throw new AppError(
          409,
          ProblemCode.STORE_ARCHIVED,
          "Store archived",
          "Archived stores cannot create reservations.",
        );
      }

      const [settings] = await tx
        .select()
        .from(storeSettings)
        .where(eq(storeSettings.storeId, storeId))
        .for("share");
      if (!settings) {
        throw new AppError(
          409,
          ProblemCode.STORE_SETTINGS_MISSING,
          "Store settings missing",
          "Configure store settings before creating reservations.",
        );
      }
      if (settings.reservationPolicyType === "HYBRID") {
        throw new AppError(
          422,
          ProblemCode.RESERVATION_POLICY_UNSUPPORTED,
          "Unsupported reservation policy",
          "HYBRID reservation policy semantics are not yet supported.",
        );
      }

      const [existing] = await tx
        .select()
        .from(reservations)
        .where(
          and(
            eq(reservations.storeId, storeId),
            eq(reservations.externalOrderId, input.externalOrderId),
          ),
        )
        .limit(1);

      if (existing) {
        const existingItems = await loadReservationItems(tx, existing.id);
        const existingPairs = existingItems.map((item) => ({
          variantId: item.variantId,
          quantity: formatQuantity(q(item.requestedQuantity)),
        }));
        if (!itemsMatch(existingPairs, expectedPairs)) {
          throw new AppError(
            409,
            ProblemCode.CONFLICT,
            "Reservation conflict",
            `External order "${input.externalOrderId}" is already reserved with different items or quantities.`,
          );
        }
        return {
          reservation: toReservationDto(existing, existingItems),
          created: false,
          deliveryIds: [],
        };
      }

      // Verify all variants exist and are active/enabled in this store.
      const variantRows = await tx
        .select({
          variantId: productVariants.id,
          variantStatus: productVariants.status,
          productStatus: products.status,
        })
        .from(productVariants)
        .innerJoin(products, eq(products.id, productVariants.productId))
        .where(inArray(productVariants.id, variantIds));

      const variantById = new Map(variantRows.map((row) => [row.variantId, row]));
      for (const id of variantIds) {
        if (!variantById.has(id)) {
          throw new AppError(
            404,
            ProblemCode.NOT_FOUND,
            "Variant not found",
            `No variant exists with id "${id}".`,
          );
        }
      }

      const storeProductRows = await tx
        .select({
          variantId: storeProducts.variantId,
          enabled: storeProducts.enabled,
        })
        .from(storeProducts)
        .where(
          and(
            eq(storeProducts.storeId, storeId),
            inArray(storeProducts.variantId, variantIds),
          ),
        );
      const enabledByVariant = new Map(
        storeProductRows.map((row) => [row.variantId, row.enabled]),
      );

      for (const id of variantIds) {
        const meta = variantById.get(id)!;
        if (
          meta.variantStatus !== "ACTIVE" ||
          meta.productStatus !== "ACTIVE" ||
          !enabledByVariant.get(id)
        ) {
          throw new AppError(
            409,
            ProblemCode.PRODUCT_NOT_AVAILABLE_IN_STORE,
            "Product not available in store",
            `Variant "${id}" is not active and enabled in this store.`,
          );
        }
      }

      // Lock pools in ascending variantId order and validate stock across all items.
      const lockedPools: Array<{
        variantId: string;
        qty: Decimal;
        reservedBefore: Decimal;
      }> = [];

      for (const item of sorted) {
        const pool = await lockPool(tx, item.variantId);
        const onHand =
          pool.trackingMode === "CENTRAL"
            ? q(pool.onHandQuantity)
            : await sumWarehouseStock(tx, item.variantId);
        const reservedBefore = q(pool.reservedQuantity);
        const available = onHand.minus(reservedBefore);

        if (available.lt(item.qty)) {
          throw insufficientStock(
            `Variant "${item.variantId}" has ${formatQuantity(Decimal.max(available, 0))} available, cannot reserve ${formatQuantity(item.qty)}.`,
          );
        }

        assertWithinRange(reservedBefore.plus(item.qty));
        lockedPools.push({
          variantId: item.variantId,
          qty: item.qty,
          reservedBefore,
        });
      }

      const now = new Date();
      const policyType = settings.reservationPolicyType;
      const ttlSeconds =
        policyType === "AUTOMATIC"
          ? settings.automaticReservationTtlSeconds
          : null;
      const expiresAt =
        policyType === "AUTOMATIC"
          ? new Date(now.getTime() + settings.automaticReservationTtlSeconds * 1000)
          : null;

      const [reservation] = await tx
        .insert(reservations)
        .values({
          storeId,
          externalOrderId: input.externalOrderId,
          status: "ACTIVE",
          policyType,
          ttlSeconds,
          expiresAt,
          policySnapshot: {
            policyType,
            automaticReservationTtlSeconds: settings.automaticReservationTtlSeconds,
          },
          requestedAt: now,
          createdBy: actor.userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const insertedItems: ReservationItemRow[] = [];
      for (const entry of lockedPools) {
        const reservedAfter = entry.reservedBefore.plus(entry.qty);

        const [itemRow] = await tx
          .insert(reservationItems)
          .values({
            reservationId: reservation!.id,
            variantId: entry.variantId,
            requestedQuantity: formatQuantity(entry.qty),
            fulfilledQuantity: "0.000",
            releasedQuantity: "0.000",
            status: "ACTIVE",
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        insertedItems.push(itemRow!);

        await tx
          .update(stockPools)
          .set({
            reservedQuantity: formatQuantity(reservedAfter),
            updatedAt: now,
          })
          .where(eq(stockPools.variantId, entry.variantId));

        await tx.insert(reservationEvents).values({
          reservationItemId: itemRow!.id,
          eventType: "RESERVED",
          quantity: formatQuantity(entry.qty),
          reservedBefore: formatQuantity(entry.reservedBefore),
          reservedAfter: formatQuantity(reservedAfter),
          relatedStockMovementId: null,
          sourceType: "reservation",
          sourceId: reservation!.id,
          actorId: actor.userId,
        });
      }

      const dto = toReservationDto(reservation!, insertedItems);
      await recordAudit(tx, actor, {
        action: "reservation.created",
        entityType: "reservation",
        entityId: reservation!.id,
        after: dto,
      });

      const outbox = await emitOutboxEvent(tx, {
        eventType: "reservation.created",
        storeId,
        payload: {
          reservationId: dto.id,
          storeId,
          externalOrderId: dto.externalOrderId,
          status: dto.status,
          items: dto.items,
        },
        occurredAt: now,
      });

      return { reservation: dto, created: true, deliveryIds: outbox.deliveryIds };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      const reservation = await replayExistingReservation(
        getDb(),
        storeId,
        input.externalOrderId,
        expectedPairs,
      );
      return { reservation, created: false };
    }
    throw error;
  }

  await attemptDeliveriesBestEffort(outcome.deliveryIds);
  return { reservation: outcome.reservation, created: outcome.created };
}

/* -------------------------------------------------------------------------- */
/* Fulfill                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Partially or fully fulfill a reservation, deducting physical stock and
 * releasing the fulfilled reservation quantity in one transaction.
 * Idempotent per `(storeId, externalReference)`.
 */
export async function fulfillReservation(
  actor: Actor,
  storeId: string,
  reservationId: string,
  input: ReservationFulfillInput,
): Promise<{ result: FulfillmentResultShape; created: boolean }> {
  const sorted = sortItems(input.items);
  const expectedWarehouseId = input.warehouseId ?? null;
  const expectedPairs = sorted.map((item) => ({
    variantId: item.variantId,
    quantity: formatQuantity(item.qty),
  }));

  type TxOutcome =
    | { kind: "expired"; deliveryIds: string[] }
    | { kind: "replay"; result: FulfillmentResultShape }
    | { kind: "created"; result: FulfillmentResultShape; deliveryIds: string[] };

  let outcome: TxOutcome;
  try {
    outcome = await getDb().transaction(async (tx): Promise<TxOutcome> => {
      const [reservation] = await tx
        .select()
        .from(reservations)
        .where(
          and(
            eq(reservations.id, reservationId),
            eq(reservations.storeId, storeId),
          ),
        )
        .for("update");

      if (!reservation) throw reservationNotFound();

      const [existingFulfillment] = await tx
        .select()
        .from(reservationFulfillments)
        .where(
          and(
            eq(reservationFulfillments.storeId, storeId),
            eq(reservationFulfillments.externalReference, input.externalReference),
          ),
        )
        .limit(1);

      if (existingFulfillment) {
        const result = await buildFulfillmentReplay(
          tx,
          existingFulfillment,
          reservation,
          expectedWarehouseId,
          expectedPairs,
        );
        return { kind: "replay", result };
      }

      if (reservation.status === "EXPIRED") {
        throw reservationExpiredError();
      }
      if (
        reservation.status !== "ACTIVE" &&
        reservation.status !== "PARTIALLY_FULFILLED"
      ) {
        throw new AppError(
          409,
          ProblemCode.RESERVATION_NOT_ACTIVE,
          "Reservation not active",
          `Reservation is in status "${reservation.status}" and cannot be fulfilled.`,
        );
      }

      const now = new Date();
      if (isDueForExpiry(reservation, now)) {
        // Return sentinel so the expiry commits instead of rolling back.
        const deliveryIds = await expireLockedReservation(tx, reservation, now);
        return { kind: "expired", deliveryIds };
      }

      const allResItems = await loadReservationItems(tx, reservation.id);
      const resItemByVariant = new Map(
        allResItems.map((item) => [item.variantId, item]),
      );

      for (const reqItem of sorted) {
        const resItem = resItemByVariant.get(reqItem.variantId);
        if (!resItem) {
          throw new AppError(
            422,
            ProblemCode.VALIDATION_FAILED,
            "Variant not in reservation",
            `Variant "${reqItem.variantId}" is not part of this reservation.`,
          );
        }
        const remaining = q(resItem.requestedQuantity)
          .minus(q(resItem.fulfilledQuantity))
          .minus(q(resItem.releasedQuantity));
        if (reqItem.qty.gt(remaining)) {
          throw new AppError(
            409,
            ProblemCode.FULFILLMENT_EXCEEDS_RESERVED,
            "Fulfillment exceeds reserved quantity",
            `Variant "${reqItem.variantId}" has ${formatQuantity(remaining)} remaining reserved; cannot fulfill ${formatQuantity(reqItem.qty)}.`,
          );
        }
      }

      // Lock pools in ascending variantId order.
      const lockedPools = new Map<
        string,
        Awaited<ReturnType<typeof lockPool>>
      >();
      let needsWarehouse = false;
      for (const reqItem of sorted) {
        const pool = await lockPool(tx, reqItem.variantId);
        lockedPools.set(reqItem.variantId, pool);
        if (pool.trackingMode === "WAREHOUSE") {
          needsWarehouse = true;
        }
      }

      if (needsWarehouse && !input.warehouseId) {
        throw new AppError(
          422,
          ProblemCode.TRACKING_MODE_MISMATCH,
          "Warehouse required",
          "One or more fulfilled variants use WAREHOUSE tracking; warehouseId is required.",
        );
      }

      if (input.warehouseId) {
        await assertStoreWarehouseAccess(tx, storeId, input.warehouseId);
        await shareWarehouse(tx, input.warehouseId);
      }

      // Pre-check physical stock before writing any movements or fulfillment rows.
      const prechecked: Array<{
        reqItem: (typeof sorted)[number];
        resItem: ReservationItemRow;
        pool: Awaited<ReturnType<typeof lockPool>>;
        onHandBefore: Decimal;
        warehouseBefore: Decimal | null;
        reservedBefore: Decimal;
      }> = [];

      for (const reqItem of sorted) {
        const resItem = resItemByVariant.get(reqItem.variantId)!;
        const pool = lockedPools.get(reqItem.variantId)!;
        const reservedBefore = q(pool.reservedQuantity);
        if (reservedBefore.lt(reqItem.qty)) {
          throw insufficientStock(
            `Variant "${reqItem.variantId}" reserved pool is ${formatQuantity(reservedBefore)}, below ${formatQuantity(reqItem.qty)}.`,
          );
        }

        if (pool.trackingMode === "CENTRAL") {
          const onHandBefore = q(pool.onHandQuantity);
          if (onHandBefore.lt(reqItem.qty)) {
            throw insufficientStock(
              `Variant "${reqItem.variantId}" has ${formatQuantity(onHandBefore)} central on-hand, cannot fulfill ${formatQuantity(reqItem.qty)}.`,
            );
          }
          prechecked.push({
            reqItem,
            resItem,
            pool,
            onHandBefore,
            warehouseBefore: null,
            reservedBefore,
          });
        } else {
          const warehouseBefore = await lockWarehouseStock(
            tx,
            input.warehouseId!,
            reqItem.variantId,
          );
          if (warehouseBefore.lt(reqItem.qty)) {
            throw insufficientStock(
              `Warehouse holds ${formatQuantity(warehouseBefore)} of variant "${reqItem.variantId}", cannot fulfill ${formatQuantity(reqItem.qty)}.`,
            );
          }
          prechecked.push({
            reqItem,
            resItem,
            pool,
            onHandBefore: warehouseBefore,
            warehouseBefore,
            reservedBefore,
          });
        }
      }

      const [fulfillment] = await tx
        .insert(reservationFulfillments)
        .values({
          reservationId: reservation.id,
          storeId,
          externalReference: input.externalReference,
          warehouseId: expectedWarehouseId,
          fulfilledAt: now,
          actorId: actor.userId,
        })
        .returning();

      const insertedFulfillmentItems: FulfillmentItemRow[] = [];
      const movementByItemId = new Map<string, string>();
      const updatedItemById = new Map<string, ReservationItemRow>();

      for (const entry of prechecked) {
        const { reqItem, resItem, pool, reservedBefore } = entry;
        const reservedAfter = reservedBefore.minus(reqItem.qty);
        let movementWarehouseId: string | null = null;
        let movementBefore = entry.onHandBefore;

        if (pool.trackingMode === "CENTRAL") {
          const onHandAfter = entry.onHandBefore.minus(reqItem.qty);
          await tx
            .update(stockPools)
            .set({
              onHandQuantity: formatQuantity(onHandAfter),
              reservedQuantity: formatQuantity(reservedAfter),
              updatedAt: now,
            })
            .where(eq(stockPools.variantId, reqItem.variantId));
        } else {
          const warehouseAfter = entry.warehouseBefore!.minus(reqItem.qty);
          await setWarehouseStock(
            tx,
            input.warehouseId!,
            reqItem.variantId,
            warehouseAfter,
          );
          await tx
            .update(stockPools)
            .set({
              reservedQuantity: formatQuantity(reservedAfter),
              updatedAt: now,
            })
            .where(eq(stockPools.variantId, reqItem.variantId));
          movementWarehouseId = input.warehouseId!;
          movementBefore = entry.warehouseBefore!;
        }

        // CENTRAL movements always keep warehouseId = null for ledger reconciliation.
        const movement = await insertMovement(tx, {
          variantId: reqItem.variantId,
          warehouseId: movementWarehouseId,
          movementType: "FULFILLMENT",
          before: movementBefore,
          delta: reqItem.qty.negated(),
          sourceType: "fulfillment",
          sourceId: fulfillment!.id,
          actorId: actor.userId,
        });

        const [fulfillmentItem] = await tx
          .insert(reservationFulfillmentItems)
          .values({
            fulfillmentId: fulfillment!.id,
            reservationItemId: resItem.id,
            variantId: reqItem.variantId,
            warehouseId: expectedWarehouseId,
            quantity: formatQuantity(reqItem.qty),
          })
          .returning();
        insertedFulfillmentItems.push(fulfillmentItem!);
        movementByItemId.set(resItem.id, movement.id);

        await tx.insert(reservationEvents).values({
          reservationItemId: resItem.id,
          eventType: "FULFILLED",
          quantity: formatQuantity(reqItem.qty),
          reservedBefore: formatQuantity(reservedBefore),
          reservedAfter: formatQuantity(reservedAfter),
          relatedStockMovementId: movement.id,
          sourceType: "fulfillment",
          sourceId: fulfillment!.id,
          actorId: actor.userId,
        });

        const newFulfilled = q(resItem.fulfilledQuantity).plus(reqItem.qty);
        const newRemaining = q(resItem.requestedQuantity)
          .minus(newFulfilled)
          .minus(q(resItem.releasedQuantity));
        const newItemStatus = newRemaining.isZero()
          ? "FULFILLED"
          : "PARTIALLY_FULFILLED";

        const [updatedItem] = await tx
          .update(reservationItems)
          .set({
            fulfilledQuantity: formatQuantity(newFulfilled),
            status: newItemStatus,
            updatedAt: now,
          })
          .where(eq(reservationItems.id, resItem.id))
          .returning();
        updatedItemById.set(resItem.id, updatedItem!);
      }

      const finalItems = allResItems.map(
        (item) => updatedItemById.get(item.id) ?? item,
      );
      const allFulfilled = finalItems.every((item) =>
        q(item.requestedQuantity)
          .minus(q(item.fulfilledQuantity))
          .minus(q(item.releasedQuantity))
          .isZero(),
      );
      const nextStatus = allFulfilled ? "FULFILLED" : "PARTIALLY_FULFILLED";

      const [updatedReservation] = await tx
        .update(reservations)
        .set({ status: nextStatus, updatedAt: now })
        .where(eq(reservations.id, reservation.id))
        .returning();

      const result: FulfillmentResultShape = {
        fulfillment: toFulfillmentDto(
          fulfillment!,
          insertedFulfillmentItems,
          movementByItemId,
        ),
        reservation: toReservationDto(updatedReservation!, finalItems),
      };

      await recordAudit(tx, actor, {
        action: "reservation.fulfilled",
        entityType: "reservation_fulfillment",
        entityId: fulfillment!.id,
        before: { reservationStatus: reservation.status },
        after: result,
      });

      const outbox = await emitOutboxEvent(tx, {
        eventType: "reservation.fulfilled",
        storeId,
        payload: {
          reservationId: reservation.id,
          fulfillmentId: result.fulfillment.id,
          storeId,
          externalReference: result.fulfillment.externalReference,
          warehouseId: result.fulfillment.warehouseId,
          reservationStatus: result.reservation.status,
          items: result.fulfillment.items,
        },
        occurredAt: now,
      });

      return { kind: "created", result, deliveryIds: outbox.deliveryIds };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      const db = getDb();
      const [existingFulfillment] = await db
        .select()
        .from(reservationFulfillments)
        .where(
          and(
            eq(reservationFulfillments.storeId, storeId),
            eq(reservationFulfillments.externalReference, input.externalReference),
          ),
        )
        .limit(1);
      const [reservation] = await db
        .select()
        .from(reservations)
        .where(
          and(
            eq(reservations.id, reservationId),
            eq(reservations.storeId, storeId),
          ),
        )
        .limit(1);

      if (existingFulfillment && reservation) {
        const result = await buildFulfillmentReplay(
          db,
          existingFulfillment,
          reservation,
          expectedWarehouseId,
          expectedPairs,
        );
        return { result, created: false };
      }

      throw new AppError(
        409,
        ProblemCode.CONFLICT,
        "Fulfillment reference conflict",
        `External reference "${input.externalReference}" already exists.`,
      );
    }
    throw error;
  }

  if (outcome.kind === "expired") {
    await attemptDeliveriesBestEffort(outcome.deliveryIds);
    throw reservationExpiredError();
  }

  if (outcome.kind === "created") {
    await attemptDeliveriesBestEffort(outcome.deliveryIds);
  }

  return { result: outcome.result, created: outcome.kind === "created" };
}

/* -------------------------------------------------------------------------- */
/* Cancel                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Cancel an open reservation, releasing all remaining reserved stock.
 * Already-fulfilled lines retain their `FULFILLED` status.
 */
export async function cancelReservation(
  actor: Actor,
  storeId: string,
  reservationId: string,
  input: ReservationCancelInput,
): Promise<ReservationShape> {
  type TxOutcome =
    | { kind: "expired"; deliveryIds: string[] }
    | { kind: "cancelled"; reservation: ReservationShape; deliveryIds: string[] };

  const outcome = await getDb().transaction(async (tx): Promise<TxOutcome> => {
    const [reservation] = await tx
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.id, reservationId),
          eq(reservations.storeId, storeId),
        ),
      )
      .for("update");

    if (!reservation) throw reservationNotFound();

    if (reservation.status === "EXPIRED") {
      throw reservationExpiredError();
    }
    if (
      reservation.status !== "ACTIVE" &&
      reservation.status !== "PARTIALLY_FULFILLED"
    ) {
      throw new AppError(
        409,
        ProblemCode.RESERVATION_NOT_ACTIVE,
        "Reservation not active",
        `Reservation is in status "${reservation.status}" and cannot be cancelled.`,
      );
    }

    const now = new Date();
    if (isDueForExpiry(reservation, now)) {
      const deliveryIds = await expireLockedReservation(tx, reservation, now);
      return { kind: "expired", deliveryIds };
    }

    const items = await loadReservationItems(tx, reservation.id);
    const updatedItems: ReservationItemRow[] = [];

    for (const item of items) {
      const requested = q(item.requestedQuantity);
      const fulfilled = q(item.fulfilledQuantity);
      const released = q(item.releasedQuantity);
      const remaining = requested.minus(fulfilled).minus(released);

      if (remaining.lte(0)) {
        updatedItems.push(item);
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
        eventType: "RELEASED",
        quantity: formatQuantity(remaining),
        reservedBefore: formatQuantity(reservedBefore),
        reservedAfter: formatQuantity(reservedAfter),
        relatedStockMovementId: null,
        sourceType: "cancellation",
        sourceId: reservation.id,
        actorId: actor.userId,
      });

      const [updatedItem] = await tx
        .update(reservationItems)
        .set({
          releasedQuantity: formatQuantity(released.plus(remaining)),
          status: "CANCELLED",
          updatedAt: now,
        })
        .where(eq(reservationItems.id, item.id))
        .returning();
      updatedItems.push(updatedItem!);
    }

    const [updatedReservation] = await tx
      .update(reservations)
      .set({ status: "CANCELLED", updatedAt: now })
      .where(eq(reservations.id, reservation.id))
      .returning();

    const dto = toReservationDto(updatedReservation!, updatedItems);

    await recordAudit(tx, actor, {
      action: "reservation.cancelled",
      entityType: "reservation",
      entityId: reservation.id,
      before: { status: reservation.status },
      after: {
        status: "CANCELLED",
        reasonCode: input.reasonCode ?? null,
        note: input.note ?? null,
      },
    });

    const outbox = await emitOutboxEvent(tx, {
      eventType: "reservation.cancelled",
      storeId,
      payload: {
        reservationId: reservation.id,
        storeId,
        externalOrderId: reservation.externalOrderId,
        reasonCode: input.reasonCode ?? null,
        note: input.note ?? null,
      },
      occurredAt: now,
    });

    return { kind: "cancelled", reservation: dto, deliveryIds: outbox.deliveryIds };
  });

  if (outcome.kind === "expired") {
    await attemptDeliveriesBestEffort(outcome.deliveryIds);
    throw reservationExpiredError();
  }

  await attemptDeliveriesBestEffort(outcome.deliveryIds);
  return outcome.reservation;
}
