import { and, desc, eq, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { stockPools, warehouseTransfers } from "@/db/schema";
import { recordAudit, type Actor } from "@/server/audit";
import { isUniqueViolation } from "@/server/db-errors";
import { getDb } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import { formatQuantity, parseQuantity } from "@/lib/quantity";
import { attemptDeliveriesBestEffort } from "@/modules/outbox/delivery";
import { emitOutboxEvent } from "@/modules/outbox/events";
import {
  WarehouseTransferDto,
  WarehouseTransferListQuery,
  type WarehouseTransferInput,
} from "./schemas";
import {
  assertWithinRange,
  insertMovement,
  insufficientStock,
  lockPool,
  lockWarehouseStock,
  q,
  setWarehouseStock,
  shareWarehouse,
} from "./stock";

type TransferRow = typeof warehouseTransfers.$inferSelect;
type TransferShape = z.infer<typeof WarehouseTransferDto>;

function toTransferDto(row: TransferRow): TransferShape {
  return {
    id: row.id,
    variantId: row.variantId,
    fromWarehouseId: row.fromWarehouseId,
    toWarehouseId: row.toWarehouseId,
    quantity: formatQuantity(q(row.quantity)),
    status: row.status,
    reference: row.reference,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

/**
 * Move stock between two warehouses (WAREHOUSE mode only). Completes
 * immediately: one transfer row plus paired TRANSFER_OUT / TRANSFER_IN
 * movements referencing it. Total on-hand and reserved are unchanged, so no
 * reservation check is needed. A repeated `reference` returns 409 CONFLICT.
 */
export async function createWarehouseTransfer(
  actor: Actor,
  input: WarehouseTransferInput,
): Promise<TransferShape> {
  const quantity = parseQuantity(input.quantity);

  let outcome: { dto: TransferShape; deliveryIds: string[] };

  try {
    outcome = await getDb().transaction(async (tx) => {
      const pool = await lockPool(tx, input.variantId);
      if (pool.trackingMode !== "WAREHOUSE") {
        throw new AppError(
          422,
          ProblemCode.TRACKING_MODE_MISMATCH,
          "Tracking mode mismatch",
          "Transfers require WAREHOUSE tracking for the variant.",
        );
      }

      // Deterministic lock order across concurrent transfers in either direction.
      const ordered = [input.fromWarehouseId, input.toWarehouseId].sort();
      const balances = new Map<string, ReturnType<typeof q>>();
      for (const warehouseId of ordered) {
        await shareWarehouse(tx, warehouseId, {
          allowArchived: warehouseId === input.fromWarehouseId,
        });
        balances.set(warehouseId, await lockWarehouseStock(tx, warehouseId, input.variantId));
      }

      const fromBefore = balances.get(input.fromWarehouseId)!;
      const toBefore = balances.get(input.toWarehouseId)!;
      if (fromBefore.lt(quantity)) {
        throw insufficientStock(
          `The source warehouse holds ${formatQuantity(fromBefore)}; cannot transfer ${formatQuantity(quantity)}.`,
        );
      }
      const toAfter = toBefore.plus(quantity);
      assertWithinRange(toAfter);

      const now = new Date();
      const [transfer] = await tx
        .insert(warehouseTransfers)
        .values({
          variantId: input.variantId,
          fromWarehouseId: input.fromWarehouseId,
          toWarehouseId: input.toWarehouseId,
          quantity: formatQuantity(quantity),
          status: "COMPLETED",
          reference: input.reference ?? null,
          createdBy: actor.userId,
          completedAt: now,
        })
        .returning();

      const common = {
        variantId: input.variantId,
        sourceType: "warehouse_transfer",
        sourceId: transfer!.id,
        note: input.note ?? null,
        actorId: actor.userId,
      };
      await insertMovement(tx, {
        ...common,
        warehouseId: input.fromWarehouseId,
        movementType: "TRANSFER_OUT",
        before: fromBefore,
        delta: quantity.negated(),
      });
      await insertMovement(tx, {
        ...common,
        warehouseId: input.toWarehouseId,
        movementType: "TRANSFER_IN",
        before: toBefore,
        delta: quantity,
      });
      await setWarehouseStock(tx, input.fromWarehouseId, input.variantId, fromBefore.minus(quantity));
      await setWarehouseStock(tx, input.toWarehouseId, input.variantId, toAfter);
      await tx
        .update(stockPools)
        .set({ updatedAt: now })
        .where(eq(stockPools.variantId, input.variantId));

      const dto = toTransferDto(transfer!);
      await recordAudit(tx, actor, {
        action: "warehouse_transfer.completed",
        entityType: "warehouse_transfer",
        entityId: transfer!.id,
        after: dto,
      });
      const outbox = await emitOutboxEvent(tx, {
        eventType: "inventory.transfer_completed",
        storeId: null,
        payload: dto,
        occurredAt: now,
      });
      return { dto, deliveryIds: outbox.deliveryIds };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError(
        409,
        ProblemCode.CONFLICT,
        "Conflict",
        `A transfer with reference "${input.reference}" already exists.`,
      );
    }
    throw error;
  }

  await attemptDeliveriesBestEffort(outcome.deliveryIds);
  return outcome.dto;
}

export async function getWarehouseTransfer(id: string): Promise<TransferShape> {
  const [row] = await getDb()
    .select()
    .from(warehouseTransfers)
    .where(eq(warehouseTransfers.id, id))
    .limit(1);
  if (!row) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Transfer not found",
      `No warehouse transfer exists with id "${id}".`,
    );
  }
  return toTransferDto(row);
}

export async function listWarehouseTransfers(
  query: z.infer<typeof WarehouseTransferListQuery>,
): Promise<{ data: TransferShape[]; nextCursor: string | null }> {
  const conditions: SQL[] = [];
  if (query.variantId) conditions.push(eq(warehouseTransfers.variantId, query.variantId));
  if (query.warehouseId) {
    conditions.push(
      or(
        eq(warehouseTransfers.fromWarehouseId, query.warehouseId),
        eq(warehouseTransfers.toWarehouseId, query.warehouseId),
      )!,
    );
  }
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${warehouseTransfers.createdAt}, ${warehouseTransfers.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await getDb()
    .select()
    .from(warehouseTransfers)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(warehouseTransfers.createdAt), desc(warehouseTransfers.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map(toTransferDto),
    nextCursor:
      rows.length > query.limit && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}
