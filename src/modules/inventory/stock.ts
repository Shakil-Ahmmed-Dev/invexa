import Decimal from "decimal.js";
import { and, asc, desc, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  productVariants,
  stockMovements,
  stockPools,
  warehouseStock,
  warehouses,
} from "@/db/schema";
import { recordAudit, type Actor } from "@/server/audit";
import { getDb, type Executor } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import { formatQuantity, parseQuantity } from "@/lib/quantity";
import { attemptDeliveriesBestEffort } from "@/modules/outbox/delivery";
import { emitOutboxEvent } from "@/modules/outbox/events";
import {
  StockMovementDto,
  StockMovementListQuery,
  VariantStockDto,
  type StockAdjustmentInput,
  type TrackingModeInput,
} from "./schemas";

/**
 * Inventory ledger services.
 *
 * Invariants:
 * - Every physical change appends one `stock_movements` row in the same
 *   transaction as the projection update (`stock_pools` / `warehouse_stock`).
 * - `stock_movements.warehouse_id` is set exactly when the movement changed a
 *   `warehouse_stock` row; otherwise it changed the CENTRAL pool on-hand. This
 *   lets reconciliation recompute every projection from the ledger alone.
 * - Lock order: `stock_pools` row first (ascending variant id when several),
 *   then warehouse rows in ascending warehouse id.
 */

export type PoolRow = typeof stockPools.$inferSelect;
type MovementRow = typeof stockMovements.$inferSelect;
type MovementType = MovementRow["movementType"];
type StockMovementShape = z.infer<typeof StockMovementDto>;
type VariantStockShape = z.infer<typeof VariantStockDto>;

/** Largest value NUMERIC(18,3) can hold. */
export const MAX_QUANTITY = new Decimal("999999999999999.999");

export function q(value: string | null | undefined): Decimal {
  return new Decimal(value ?? "0");
}

export function assertWithinRange(value: Decimal): void {
  if (value.gt(MAX_QUANTITY)) {
    throw new AppError(
      422,
      ProblemCode.QUANTITY_OUT_OF_RANGE,
      "Quantity out of range",
      "The resulting quantity exceeds the supported NUMERIC(18,3) range.",
    );
  }
}

export function insufficientStock(detail: string): AppError {
  return new AppError(409, ProblemCode.INSUFFICIENT_STOCK, "Insufficient stock", detail);
}

function toMovementDto(row: MovementRow): StockMovementShape {
  return {
    id: row.id,
    variantId: row.variantId,
    warehouseId: row.warehouseId,
    movementType: row.movementType,
    quantityDelta: formatQuantity(q(row.quantityDelta)),
    quantityBefore: formatQuantity(q(row.quantityBefore)),
    quantityAfter: formatQuantity(q(row.quantityAfter)),
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    reasonCode: row.reasonCode,
    note: row.note,
    actorId: row.actorId,
    createdAt: row.createdAt.toISOString(),
  };
}

function variantNotFound(id: string): AppError {
  return new AppError(
    404,
    ProblemCode.NOT_FOUND,
    "Variant not found",
    `No variant exists with id "${id}".`,
  );
}

function warehouseNotFound(id: string): AppError {
  return new AppError(
    404,
    ProblemCode.NOT_FOUND,
    "Warehouse not found",
    `No warehouse exists with id "${id}".`,
  );
}

async function assertVariantExists(executor: Executor, variantId: string): Promise<void> {
  const [variant] = await executor
    .select({ id: productVariants.id })
    .from(productVariants)
    .where(eq(productVariants.id, variantId))
    .limit(1);
  if (!variant) throw variantNotFound(variantId);
}

/**
 * Lock (creating if needed) the per-variant pool row. New pools start in
 * CENTRAL mode with zero on-hand.
 */
export async function lockPool(tx: Executor, variantId: string): Promise<PoolRow> {
  await assertVariantExists(tx, variantId);
  await tx
    .insert(stockPools)
    .values({ variantId, trackingMode: "CENTRAL", onHandQuantity: "0" })
    .onConflictDoNothing();
  const [pool] = await tx
    .select()
    .from(stockPools)
    .where(eq(stockPools.variantId, variantId))
    .for("update");
  return pool!;
}

/**
 * Hold a warehouse row `FOR SHARE` so it cannot be archived (which takes
 * `FOR UPDATE`) while stock is posted into it. Archived warehouses are
 * rejected unless `allowArchived` (stock may still leave them).
 */
export async function shareWarehouse(
  tx: Executor,
  warehouseId: string,
  options: { allowArchived?: boolean } = {},
): Promise<typeof warehouses.$inferSelect> {
  const [row] = await tx
    .select()
    .from(warehouses)
    .where(eq(warehouses.id, warehouseId))
    .for("share");
  if (!row) throw warehouseNotFound(warehouseId);
  if (row.status === "ARCHIVED" && !options.allowArchived) {
    throw new AppError(
      409,
      ProblemCode.WAREHOUSE_ARCHIVED,
      "Warehouse archived",
      "Stock cannot be added to an archived warehouse.",
    );
  }
  return row;
}

/** Lock (creating at zero if needed) one `warehouse_stock` row. */
export async function lockWarehouseStock(
  tx: Executor,
  warehouseId: string,
  variantId: string,
): Promise<Decimal> {
  await tx
    .insert(warehouseStock)
    .values({ warehouseId, variantId, onHandQuantity: "0" })
    .onConflictDoNothing();
  const [row] = await tx
    .select({ onHand: warehouseStock.onHandQuantity })
    .from(warehouseStock)
    .where(
      and(
        eq(warehouseStock.warehouseId, warehouseId),
        eq(warehouseStock.variantId, variantId),
      ),
    )
    .for("update");
  return q(row!.onHand);
}

/** Sum of warehouse on-hand for a variant. Call while holding the pool lock. */
export async function sumWarehouseStock(
  executor: Executor,
  variantId: string,
): Promise<Decimal> {
  const [row] = await executor
    .select({
      total: sql<string>`coalesce(sum(${warehouseStock.onHandQuantity}), 0)::text`,
    })
    .from(warehouseStock)
    .where(eq(warehouseStock.variantId, variantId));
  return q(row?.total);
}

export async function setWarehouseStock(
  tx: Executor,
  warehouseId: string,
  variantId: string,
  value: Decimal,
): Promise<void> {
  await tx
    .update(warehouseStock)
    .set({ onHandQuantity: formatQuantity(value), updatedAt: new Date() })
    .where(
      and(
        eq(warehouseStock.warehouseId, warehouseId),
        eq(warehouseStock.variantId, variantId),
      ),
    );
}

export async function insertMovement(
  tx: Executor,
  values: {
    variantId: string;
    warehouseId: string | null;
    movementType: MovementType;
    before: Decimal;
    delta: Decimal;
    sourceType?: string | null;
    sourceId?: string | null;
    reasonCode?: string | null;
    note?: string | null;
    actorId: string;
  },
): Promise<MovementRow> {
  const [row] = await tx
    .insert(stockMovements)
    .values({
      variantId: values.variantId,
      warehouseId: values.warehouseId,
      movementType: values.movementType,
      quantityBefore: formatQuantity(values.before),
      quantityDelta: formatQuantity(values.delta),
      quantityAfter: formatQuantity(values.before.plus(values.delta)),
      sourceType: values.sourceType ?? null,
      sourceId: values.sourceId ?? null,
      reasonCode: values.reasonCode ?? null,
      note: values.note ?? null,
      actorId: values.actorId,
    })
    .returning();
  return row!;
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

/** Current stock for a variant. Unlocked read; values are a snapshot. */
export async function getVariantStock(variantId: string): Promise<VariantStockShape> {
  const db = getDb();
  await assertVariantExists(db, variantId);

  const [pool] = await db
    .select()
    .from(stockPools)
    .where(eq(stockPools.variantId, variantId))
    .limit(1);

  const rows = await db
    .select({ stock: warehouseStock, warehouse: warehouses })
    .from(warehouseStock)
    .innerJoin(warehouses, eq(warehouses.id, warehouseStock.warehouseId))
    .where(eq(warehouseStock.variantId, variantId))
    .orderBy(asc(warehouses.code));

  const mode = pool?.trackingMode ?? "CENTRAL";
  const onHand =
    mode === "WAREHOUSE"
      ? rows.reduce((total, row) => total.plus(q(row.stock.onHandQuantity)), new Decimal(0))
      : q(pool?.onHandQuantity);
  const reserved = q(pool?.reservedQuantity);

  return {
    variantId,
    trackingMode: mode,
    onHand: formatQuantity(onHand),
    reserved: formatQuantity(reserved),
    available: formatQuantity(Decimal.max(onHand.minus(reserved), 0)),
    warehouses: rows.map((row) => ({
      warehouseId: row.warehouse.id,
      code: row.warehouse.code,
      name: row.warehouse.name,
      status: row.warehouse.status,
      onHand: formatQuantity(q(row.stock.onHandQuantity)),
      updatedAt: row.stock.updatedAt.toISOString(),
    })),
    updatedAt: pool?.updatedAt.toISOString() ?? null,
  };
}

export async function listStockMovements(
  query: z.infer<typeof StockMovementListQuery>,
): Promise<{ data: StockMovementShape[]; nextCursor: string | null }> {
  const conditions: SQL[] = [];
  if (query.variantId) conditions.push(eq(stockMovements.variantId, query.variantId));
  if (query.warehouseId) conditions.push(eq(stockMovements.warehouseId, query.warehouseId));
  if (query.movementType) conditions.push(eq(stockMovements.movementType, query.movementType));
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${stockMovements.createdAt}, ${stockMovements.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await getDb()
    .select()
    .from(stockMovements)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(stockMovements.createdAt), desc(stockMovements.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map(toMovementDto),
    nextCursor:
      rows.length > query.limit && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}

/* -------------------------------------------------------------------------- */
/* Manual movements                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Post an operator movement (OPENING, ADJUSTMENT, WRITE_OFF, CORRECTION).
 * CENTRAL pools change `stock_pools.on_hand_quantity` and must not name a
 * warehouse; WAREHOUSE pools require one. Outflows can never take on-hand
 * below zero or below the reserved quantity.
 */
export async function postStockAdjustment(
  actor: Actor,
  input: StockAdjustmentInput,
): Promise<StockMovementShape> {
  const delta = parseQuantity(input.quantityDelta);

  const { dto, deliveryIds } = await getDb().transaction(async (tx) => {
    const pool = await lockPool(tx, input.variantId);
    const reserved = q(pool.reservedQuantity);
    let movement: MovementRow;

    if (pool.trackingMode === "CENTRAL") {
      if (input.warehouseId) {
        throw new AppError(
          422,
          ProblemCode.TRACKING_MODE_MISMATCH,
          "Tracking mode mismatch",
          "The variant uses CENTRAL tracking; omit warehouseId.",
        );
      }
      const before = q(pool.onHandQuantity);
      const after = before.plus(delta);
      if (after.lt(reserved)) {
        throw insufficientStock(
          `On-hand would drop to ${formatQuantity(after)}, below the reserved ${formatQuantity(reserved)}.`,
        );
      }
      assertWithinRange(after);

      await tx
        .update(stockPools)
        .set({ onHandQuantity: formatQuantity(after), updatedAt: new Date() })
        .where(eq(stockPools.variantId, input.variantId));
      movement = await insertMovement(tx, {
        variantId: input.variantId,
        warehouseId: null,
        movementType: input.movementType,
        before,
        delta,
        sourceType: "manual",
        reasonCode: input.reasonCode,
        note: input.note,
        actorId: actor.userId,
      });
    } else {
      if (!input.warehouseId) {
        throw new AppError(
          422,
          ProblemCode.TRACKING_MODE_MISMATCH,
          "Tracking mode mismatch",
          "The variant uses WAREHOUSE tracking; warehouseId is required.",
        );
      }
      // Removing stock from an archived warehouse is allowed; adding is not.
      await shareWarehouse(tx, input.warehouseId, { allowArchived: delta.isNegative() });
      const before = await lockWarehouseStock(tx, input.warehouseId, input.variantId);
      const after = before.plus(delta);
      if (after.isNegative()) {
        throw insufficientStock(
          `The warehouse holds ${formatQuantity(before)}; cannot remove ${formatQuantity(delta.abs())}.`,
        );
      }
      assertWithinRange(after);
      const total = (await sumWarehouseStock(tx, input.variantId)).plus(delta);
      if (total.lt(reserved)) {
        throw insufficientStock(
          `Total on-hand would drop to ${formatQuantity(total)}, below the reserved ${formatQuantity(reserved)}.`,
        );
      }
      assertWithinRange(total);

      await setWarehouseStock(tx, input.warehouseId, input.variantId, after);
      await tx
        .update(stockPools)
        .set({ updatedAt: new Date() })
        .where(eq(stockPools.variantId, input.variantId));
      movement = await insertMovement(tx, {
        variantId: input.variantId,
        warehouseId: input.warehouseId,
        movementType: input.movementType,
        before,
        delta,
        sourceType: "manual",
        reasonCode: input.reasonCode,
        note: input.note,
        actorId: actor.userId,
      });
    }

    const dto = toMovementDto(movement);
    await recordAudit(tx, actor, {
      action: "stock.adjusted",
      entityType: "stock_movement",
      entityId: movement.id,
      after: dto,
    });
    const outbox = await emitOutboxEvent(tx, {
      eventType: "inventory.stock_adjusted",
      storeId: null,
      payload: dto,
      occurredAt: movement.createdAt,
    });
    return { dto, deliveryIds: outbox.deliveryIds };
  });

  await attemptDeliveriesBestEffort(deliveryIds);
  return dto;
}

/* -------------------------------------------------------------------------- */
/* Tracking mode                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Switch a variant from CENTRAL to WAREHOUSE tracking (D-006). Existing
 * central on-hand moves into `warehouseId` through a paired pair of CORRECTION
 * movements so the ledger stays balanced. Reserved stock is global and is
 * unaffected. WAREHOUSE -> CENTRAL is not supported (`TRACKING_MODE_LOCKED`).
 */
export async function setTrackingMode(
  actor: Actor,
  variantId: string,
  input: TrackingModeInput,
): Promise<VariantStockShape> {
  const deliveryIds = await getDb().transaction(async (tx) => {
    const pool = await lockPool(tx, variantId);
    if (pool.trackingMode === input.trackingMode) return [];

    if (pool.trackingMode === "WAREHOUSE") {
      throw new AppError(
        409,
        ProblemCode.TRACKING_MODE_LOCKED,
        "Tracking mode locked",
        "WAREHOUSE tracking cannot be switched back to CENTRAL.",
      );
    }

    const centralOnHand = q(pool.onHandQuantity);
    if (centralOnHand.gt(0)) {
      if (!input.warehouseId) {
        throw new AppError(
          422,
          ProblemCode.VALIDATION_FAILED,
          "Warehouse required",
          "warehouseId is required to receive the existing central on-hand stock.",
        );
      }
      await shareWarehouse(tx, input.warehouseId);
      const before = await lockWarehouseStock(tx, input.warehouseId, variantId);
      const after = before.plus(centralOnHand);
      assertWithinRange(after);

      const common = {
        variantId,
        movementType: "CORRECTION" as const,
        sourceType: "tracking_mode_change",
        sourceId: variantId,
        reasonCode: "TRACKING_MODE_MIGRATION",
        note: input.note ?? null,
        actorId: actor.userId,
      };
      await insertMovement(tx, {
        ...common,
        warehouseId: null,
        before: centralOnHand,
        delta: centralOnHand.negated(),
      });
      await insertMovement(tx, {
        ...common,
        warehouseId: input.warehouseId,
        before,
        delta: centralOnHand,
      });
      await setWarehouseStock(tx, input.warehouseId, variantId, after);
    }

    await tx
      .update(stockPools)
      .set({ trackingMode: "WAREHOUSE", onHandQuantity: null, updatedAt: new Date() })
      .where(eq(stockPools.variantId, variantId));

    await recordAudit(tx, actor, {
      action: "stock_pool.tracking_mode_changed",
      entityType: "stock_pool",
      entityId: variantId,
      before: { trackingMode: "CENTRAL", onHand: formatQuantity(centralOnHand) },
      after: {
        trackingMode: "WAREHOUSE",
        warehouseId: centralOnHand.gt(0) ? input.warehouseId : null,
      },
    });

    const outbox = await emitOutboxEvent(tx, {
      eventType: "inventory.tracking_mode_changed",
      storeId: null,
      payload: {
        variantId,
        fromMode: "CENTRAL",
        toMode: "WAREHOUSE",
        warehouseId: centralOnHand.gt(0) ? input.warehouseId : null,
      },
    });

    return outbox.deliveryIds;
  });

  await attemptDeliveriesBestEffort(deliveryIds);
  return getVariantStock(variantId);
}
