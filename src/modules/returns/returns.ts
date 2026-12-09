import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  productVariants,
  reservationFulfillmentItems,
  reservationFulfillments,
  stockMovements,
  stockPools,
  stockReturns,
  stores,
} from "@/db/schema";
import { formatQuantity, parseQuantity } from "@/lib/quantity";
import {
  assertWithinRange,
  insertMovement,
  lockPool,
  lockWarehouseStock,
  q,
  setWarehouseStock,
  shareWarehouse,
} from "@/modules/inventory/stock";
import { attemptDeliveriesBestEffort } from "@/modules/outbox/delivery";
import { emitOutboxEvent } from "@/modules/outbox/events";
import { assertStoreWarehouseAccess } from "@/modules/stores/warehouses";
import { recordAudit, type Actor } from "@/server/audit";
import { getDb } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  ReturnListQuery,
  type IntegrationReturnCreateInput,
  type ReturnShape,
} from "./schemas";

type ReturnRow = typeof stockReturns.$inferSelect;

function toReturnDto(
  row: ReturnRow,
  stockMovementId: string | null,
): ReturnShape {
  return {
    id: row.id,
    storeId: row.storeId,
    variantId: row.variantId,
    fulfillmentId: row.fulfillmentId,
    quantity: formatQuantity(q(row.quantity)),
    disposition: row.disposition,
    reasonCode: row.reasonCode,
    note: row.note,
    externalOrderId: row.externalOrderId,
    actorId: row.actorId,
    stockMovementId,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Record an immutable stock return (`RESTOCK` or `WRITE_OFF`).
 * - `RESTOCK` increments central or warehouse on-hand stock and appends a
 *   `RETURN_RESTOCK` `stock_movements` row.
 * - `WRITE_OFF` records the return without changing physical stock.
 */
export async function recordReturn(
  actor: Actor,
  storeId: string,
  input: IntegrationReturnCreateInput,
): Promise<ReturnShape> {
  const qty = parseQuantity(input.quantity);
  assertWithinRange(qty);

  const { dto, deliveryIds } = await getDb().transaction(async (tx) => {
    const [store] = await tx
      .select({ id: stores.id, status: stores.status })
      .from(stores)
      .where(eq(stores.id, storeId))
      .for("share");

    if (!store) {
      throw new AppError(
        404,
        ProblemCode.NOT_FOUND,
        "Store not found",
        `No store exists with id "${storeId}".`,
      );
    }
    if (store.status === "ARCHIVED") {
      throw new AppError(
        409,
        ProblemCode.STORE_ARCHIVED,
        "Store archived",
        "Archived stores cannot record returns.",
      );
    }

    if (input.fulfillmentId) {
      const [fulfillment] = await tx
        .select({ id: reservationFulfillments.id })
        .from(reservationFulfillments)
        .where(
          and(
            eq(reservationFulfillments.id, input.fulfillmentId),
            eq(reservationFulfillments.storeId, storeId),
          ),
        )
        .for("share");

      if (!fulfillment) {
        throw new AppError(
          404,
          ProblemCode.NOT_FOUND,
          "Fulfillment not found",
          `No fulfillment exists with id "${input.fulfillmentId}" for this store.`,
        );
      }

      const [fulfillmentItem] = await tx
        .select({ id: reservationFulfillmentItems.id })
        .from(reservationFulfillmentItems)
        .where(
          and(
            eq(reservationFulfillmentItems.fulfillmentId, input.fulfillmentId),
            eq(reservationFulfillmentItems.variantId, input.variantId),
          ),
        )
        .limit(1);

      if (!fulfillmentItem) {
        throw new AppError(
          422,
          ProblemCode.RETURN_FULFILLMENT_MISMATCH,
          "Return fulfillment mismatch",
          `Variant "${input.variantId}" was not part of fulfillment "${input.fulfillmentId}".`,
        );
      }
    }

    let lockedPool: Awaited<ReturnType<typeof lockPool>> | null = null;

    if (input.disposition === "RESTOCK") {
      lockedPool = await lockPool(tx, input.variantId);
      if (lockedPool.trackingMode === "CENTRAL") {
        if (input.warehouseId) {
          throw new AppError(
            422,
            ProblemCode.TRACKING_MODE_MISMATCH,
            "Tracking mode mismatch",
            "CENTRAL-tracked variants must not specify warehouseId on restock.",
          );
        }
      } else {
        if (!input.warehouseId) {
          throw new AppError(
            422,
            ProblemCode.TRACKING_MODE_MISMATCH,
            "Tracking mode mismatch",
            "WAREHOUSE-tracked variants require warehouseId on restock.",
          );
        }
        await assertStoreWarehouseAccess(tx, storeId, input.warehouseId);
        await shareWarehouse(tx, input.warehouseId);
      }
    } else {
      const [variant] = await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(eq(productVariants.id, input.variantId))
        .limit(1);
      if (!variant) {
        throw new AppError(
          404,
          ProblemCode.NOT_FOUND,
          "Variant not found",
          `No variant exists with id "${input.variantId}".`,
        );
      }
    }

    const [returnRow] = await tx
      .insert(stockReturns)
      .values({
        storeId,
        variantId: input.variantId,
        fulfillmentId: input.fulfillmentId ?? null,
        quantity: formatQuantity(qty),
        disposition: input.disposition,
        reasonCode: input.reasonCode,
        note: input.note ?? null,
        externalOrderId: input.externalOrderId ?? null,
        actorId: actor.userId,
      })
      .returning();

    let stockMovementId: string | null = null;
    if (input.disposition === "RESTOCK" && lockedPool) {
      const now = new Date();
      if (lockedPool.trackingMode === "CENTRAL") {
        const before = q(lockedPool.onHandQuantity);
        const after = before.plus(qty);
        assertWithinRange(after);

        await tx
          .update(stockPools)
          .set({ onHandQuantity: formatQuantity(after), updatedAt: now })
          .where(eq(stockPools.variantId, input.variantId));

        const movement = await insertMovement(tx, {
          variantId: input.variantId,
          warehouseId: null,
          movementType: "RETURN_RESTOCK",
          before,
          delta: qty,
          sourceType: "return",
          sourceId: returnRow!.id,
          reasonCode: input.reasonCode,
          note: input.note ?? null,
          actorId: actor.userId,
        });
        stockMovementId = movement.id;
      } else {
        const warehouseId = input.warehouseId!;
        const before = await lockWarehouseStock(tx, warehouseId, input.variantId);
        const after = before.plus(qty);
        assertWithinRange(after);

        await setWarehouseStock(tx, warehouseId, input.variantId, after);

        const movement = await insertMovement(tx, {
          variantId: input.variantId,
          warehouseId,
          movementType: "RETURN_RESTOCK",
          before,
          delta: qty,
          sourceType: "return",
          sourceId: returnRow!.id,
          reasonCode: input.reasonCode,
          note: input.note ?? null,
          actorId: actor.userId,
        });
        stockMovementId = movement.id;
      }
    }

    const returnDto = toReturnDto(returnRow!, stockMovementId);

    await recordAudit(tx, actor, {
      action: "return.recorded",
      entityType: "stock_return",
      entityId: returnDto.id,
      after: returnDto,
    });

    const outbox = await emitOutboxEvent(tx, {
      eventType: "return.recorded",
      storeId,
      payload: returnDto,
      occurredAt: returnRow!.createdAt,
    });

    return { dto: returnDto, deliveryIds: outbox.deliveryIds };
  });

  await attemptDeliveriesBestEffort(deliveryIds);
  return dto;
}

async function loadMovementsForReturns(
  returnIds: string[],
): Promise<Map<string, string>> {
  if (returnIds.length === 0) return new Map();

  const movements = await getDb()
    .select({
      id: stockMovements.id,
      sourceId: stockMovements.sourceId,
    })
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.sourceType, "return"),
        inArray(stockMovements.sourceId, returnIds),
      ),
    );

  const map = new Map<string, string>();
  for (const m of movements) {
    if (m.sourceId) {
      map.set(m.sourceId, m.id);
    }
  }
  return map;
}

export async function listReturns(
  query: z.infer<typeof ReturnListQuery>,
  allowedStoreIds: string[] | null,
): Promise<{ data: ReturnShape[]; nextCursor: string | null }> {
  if (allowedStoreIds !== null && allowedStoreIds.length === 0) {
    return { data: [], nextCursor: null };
  }

  const conditions: SQL[] = [];
  if (allowedStoreIds !== null) {
    conditions.push(inArray(stockReturns.storeId, allowedStoreIds));
  }
  if (query.storeId) conditions.push(eq(stockReturns.storeId, query.storeId));
  if (query.variantId) conditions.push(eq(stockReturns.variantId, query.variantId));
  if (query.disposition) conditions.push(eq(stockReturns.disposition, query.disposition));
  if (query.externalOrderId) {
    conditions.push(eq(stockReturns.externalOrderId, query.externalOrderId));
  }
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${stockReturns.createdAt}, ${stockReturns.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await getDb()
    .select()
    .from(stockReturns)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(stockReturns.createdAt), desc(stockReturns.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const movementMap = await loadMovementsForReturns(page.map((r) => r.id));

  return {
    data: page.map((r) => toReturnDto(r, movementMap.get(r.id) ?? null)),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

export async function getReturn(returnId: string): Promise<ReturnShape> {
  const [row] = await getDb()
    .select()
    .from(stockReturns)
    .where(eq(stockReturns.id, returnId))
    .limit(1);

  if (!row) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Return not found",
      `No stock return exists with id "${returnId}".`,
    );
  }

  const movementMap = await loadMovementsForReturns([row.id]);
  return toReturnDto(row, movementMap.get(row.id) ?? null);
}
