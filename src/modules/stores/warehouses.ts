import { and, asc, desc, eq, gt, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  storeWarehouseAccess,
  warehouseStock,
  warehouses,
} from "@/db/schema";
import { recordAudit, type Actor } from "@/server/audit";
import { mapWriteError } from "@/server/db-errors";
import { getDb, type Executor } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  StoreWarehouseDto,
  WarehouseDto,
  WarehouseListQuery,
  type StoreWarehouseGrantInput,
  type WarehouseInput,
  type WarehousePatch,
} from "./schemas";
import { assertStoreActive, lockStore } from "./stores";

type WarehouseRow = typeof warehouses.$inferSelect;
type AccessRow = typeof storeWarehouseAccess.$inferSelect;
type WarehouseDtoShape = z.infer<typeof WarehouseDto>;
type StoreWarehouseShape = z.infer<typeof StoreWarehouseDto>;

function toWarehouseDto(row: WarehouseRow): WarehouseDtoShape {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    status: row.status,
    timezone: row.timezone,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

function toStoreWarehouseDto(
  access: AccessRow,
  warehouse: WarehouseRow,
): StoreWarehouseShape {
  return {
    storeId: access.storeId,
    warehouseId: access.warehouseId,
    priority: access.priority,
    isDefault: access.isDefault,
    revokedAt: access.revokedAt?.toISOString() ?? null,
    createdAt: access.createdAt.toISOString(),
    warehouse: {
      id: warehouse.id,
      name: warehouse.name,
      code: warehouse.code,
      status: warehouse.status,
    },
  };
}

function warehouseNotFound(id: string): AppError {
  return new AppError(
    404,
    ProblemCode.NOT_FOUND,
    "Warehouse not found",
    `No warehouse exists with id "${id}".`,
  );
}

async function lockWarehouse(tx: Executor, id: string): Promise<WarehouseRow> {
  const [row] = await tx
    .select()
    .from(warehouses)
    .where(eq(warehouses.id, id))
    .for("update");
  if (!row) throw warehouseNotFound(id);
  return row;
}

/* -------------------------------------------------------------------------- */
/* Warehouses                                                                 */
/* -------------------------------------------------------------------------- */

export async function listWarehouses(
  query: z.infer<typeof WarehouseListQuery>,
): Promise<{ data: WarehouseDtoShape[]; nextCursor: string | null }> {
  const conditions: SQL[] = [];
  if (query.status) conditions.push(eq(warehouses.status, query.status));
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${warehouses.createdAt}, ${warehouses.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await getDb()
    .select()
    .from(warehouses)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(warehouses.createdAt), desc(warehouses.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map(toWarehouseDto),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

export async function getWarehouse(id: string): Promise<WarehouseDtoShape> {
  const [row] = await getDb()
    .select()
    .from(warehouses)
    .where(eq(warehouses.id, id))
    .limit(1);
  if (!row) throw warehouseNotFound(id);
  return toWarehouseDto(row);
}

export async function createWarehouse(
  actor: Actor,
  input: WarehouseInput,
): Promise<WarehouseDtoShape> {
  try {
    return await getDb().transaction(async (tx) => {
      const [row] = await tx
        .insert(warehouses)
        .values({
          name: input.name,
          code: input.code,
          ...(input.timezone ? { timezone: input.timezone } : {}),
        })
        .returning();
      const dto = toWarehouseDto(row!);
      await recordAudit(tx, actor, {
        action: "warehouse.created",
        entityType: "warehouse",
        entityId: row!.id,
        after: dto,
      });
      return dto;
    });
  } catch (error) {
    mapWriteError(error, {
      conflictDetail: `A warehouse with code "${input.code}" already exists.`,
    });
  }
}

/**
 * Update or archive a warehouse. Archiving is refused while the warehouse
 * still holds on-hand stock (`WAREHOUSE_IN_USE`) and revokes every active
 * store grant so archived warehouses can never be used for fulfillment.
 */
export async function updateWarehouse(
  actor: Actor,
  id: string,
  input: WarehousePatch,
): Promise<WarehouseDtoShape> {
  try {
    return await getDb().transaction(async (tx) => {
      const existing = await lockWarehouse(tx, id);
      const unarchiving = existing.status === "ARCHIVED" && input.status === "ACTIVE";
      if (existing.status === "ARCHIVED" && !unarchiving) {
        const hasChanges =
          (input.name !== undefined && input.name !== existing.name) ||
          (input.code !== undefined && input.code !== existing.code) ||
          (input.timezone !== undefined && input.timezone !== existing.timezone);
        if (hasChanges) {
          throw new AppError(
            409,
            ProblemCode.WAREHOUSE_ARCHIVED,
            "Warehouse archived",
            "Archived warehouses cannot be modified. Unarchive the warehouse first.",
          );
        }
      }

      const patch: Partial<typeof warehouses.$inferInsert> = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.code !== undefined) patch.code = input.code;
      if (input.timezone !== undefined) patch.timezone = input.timezone;

      const archiving = existing.status === "ACTIVE" && input.status === "ARCHIVED";
      if (archiving) {
        const [stocked] = await tx
          .select({ variantId: warehouseStock.variantId })
          .from(warehouseStock)
          .where(
            and(
              eq(warehouseStock.warehouseId, id),
              gt(warehouseStock.onHandQuantity, "0"),
            ),
          )
          .limit(1);
        if (stocked) {
          throw new AppError(
            409,
            ProblemCode.WAREHOUSE_IN_USE,
            "Warehouse in use",
            "The warehouse still holds on-hand stock. Transfer or write it off before archiving.",
          );
        }
        patch.status = "ARCHIVED";
        patch.archivedAt = new Date();
      } else if (unarchiving) {
        patch.status = "ACTIVE";
        patch.archivedAt = null;
      }

      if (Object.keys(patch).length === 0) return toWarehouseDto(existing);
      const now = new Date();
      patch.updatedAt = now;

      const [row] = await tx
        .update(warehouses)
        .set(patch)
        .where(eq(warehouses.id, id))
        .returning();

      if (archiving) {
        await tx
          .update(storeWarehouseAccess)
          .set({ revokedAt: now, isDefault: false })
          .where(
            and(
              eq(storeWarehouseAccess.warehouseId, id),
              isNull(storeWarehouseAccess.revokedAt),
            ),
          );
      }

      const after = toWarehouseDto(row!);
      await recordAudit(tx, actor, {
        action: archiving
          ? "warehouse.archived"
          : unarchiving
            ? "warehouse.unarchived"
            : "warehouse.updated",
        entityType: "warehouse",
        entityId: id,
        before: toWarehouseDto(existing),
        after,
      });
      return after;
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    mapWriteError(error, {
      conflictDetail: `A warehouse with code "${input.code}" already exists.`,
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Store-warehouse access                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Warehouses a store may fulfil from, ordered by default first, then
 * ascending priority. Revoked grants are hidden unless requested.
 */
export async function listStoreWarehouses(
  storeId: string,
  options: { includeRevoked?: boolean } = {},
): Promise<{ data: StoreWarehouseShape[] }> {
  const conditions: SQL[] = [eq(storeWarehouseAccess.storeId, storeId)];
  if (!options.includeRevoked) conditions.push(isNull(storeWarehouseAccess.revokedAt));

  const rows = await getDb()
    .select({ access: storeWarehouseAccess, warehouse: warehouses })
    .from(storeWarehouseAccess)
    .innerJoin(warehouses, eq(warehouses.id, storeWarehouseAccess.warehouseId))
    .where(and(...conditions))
    .orderBy(
      desc(storeWarehouseAccess.isDefault),
      asc(storeWarehouseAccess.priority),
      asc(warehouses.code),
    );

  return { data: rows.map((row) => toStoreWarehouseDto(row.access, row.warehouse)) };
}

/**
 * Grant (or re-grant / update) a store's access to a warehouse. Setting
 * `isDefault` clears the previous default in the same transaction; the store
 * row lock serialises concurrent default changes.
 */
export async function grantStoreWarehouse(
  actor: Actor,
  storeId: string,
  warehouseId: string,
  input: StoreWarehouseGrantInput,
): Promise<StoreWarehouseShape> {
  return getDb().transaction(async (tx) => {
    assertStoreActive(await lockStore(tx, storeId));
    const warehouse = await lockWarehouse(tx, warehouseId);
    if (warehouse.status === "ARCHIVED") {
      throw new AppError(
        409,
        ProblemCode.WAREHOUSE_ARCHIVED,
        "Warehouse archived",
        "Archived warehouses cannot be granted to a store.",
      );
    }

    const [existing] = await tx
      .select()
      .from(storeWarehouseAccess)
      .where(
        and(
          eq(storeWarehouseAccess.storeId, storeId),
          eq(storeWarehouseAccess.warehouseId, warehouseId),
        ),
      )
      .limit(1);

    const activeExisting = existing && existing.revokedAt === null ? existing : null;
    const priority = input.priority ?? activeExisting?.priority ?? 0;
    const isDefault = input.isDefault ?? activeExisting?.isDefault ?? false;

    if (isDefault) {
      await tx
        .update(storeWarehouseAccess)
        .set({ isDefault: false })
        .where(
          and(
            eq(storeWarehouseAccess.storeId, storeId),
            eq(storeWarehouseAccess.isDefault, true),
            sql`${storeWarehouseAccess.warehouseId} <> ${warehouseId}`,
          ),
        );
    }

    const [row] = await tx
      .insert(storeWarehouseAccess)
      .values({ storeId, warehouseId, priority, isDefault })
      .onConflictDoUpdate({
        target: [storeWarehouseAccess.storeId, storeWarehouseAccess.warehouseId],
        set: { priority, isDefault, revokedAt: null },
      })
      .returning();

    const after = toStoreWarehouseDto(row!, warehouse);
    await recordAudit(tx, actor, {
      action: activeExisting
        ? "store_warehouse_access.updated"
        : "store_warehouse_access.granted",
      entityType: "store_warehouse_access",
      entityId: `${storeId}:${warehouseId}`,
      before: existing ? toStoreWarehouseDto(existing, warehouse) : null,
      after,
    });
    return after;
  });
}

/**
 * Revoke a store's access to a warehouse. The row is kept (soft revoke) so
 * historical fulfillments that reference the warehouse stay explainable.
 * Revoking only narrows access, so it is allowed on archived stores.
 */
export async function revokeStoreWarehouse(
  actor: Actor,
  storeId: string,
  warehouseId: string,
): Promise<void> {
  await getDb().transaction(async (tx) => {
    await lockStore(tx, storeId);
    const [existing] = await tx
      .select({ access: storeWarehouseAccess, warehouse: warehouses })
      .from(storeWarehouseAccess)
      .innerJoin(warehouses, eq(warehouses.id, storeWarehouseAccess.warehouseId))
      .where(
        and(
          eq(storeWarehouseAccess.storeId, storeId),
          eq(storeWarehouseAccess.warehouseId, warehouseId),
          isNull(storeWarehouseAccess.revokedAt),
        ),
      )
      .limit(1);
    if (!existing) {
      throw new AppError(
        404,
        ProblemCode.NOT_FOUND,
        "Warehouse access not found",
        "The store has no active access to that warehouse.",
      );
    }

    const [row] = await tx
      .update(storeWarehouseAccess)
      .set({ revokedAt: new Date(), isDefault: false })
      .where(
        and(
          eq(storeWarehouseAccess.storeId, storeId),
          eq(storeWarehouseAccess.warehouseId, warehouseId),
        ),
      )
      .returning();

    await recordAudit(tx, actor, {
      action: "store_warehouse_access.revoked",
      entityType: "store_warehouse_access",
      entityId: `${storeId}:${warehouseId}`,
      before: toStoreWarehouseDto(existing.access, existing.warehouse),
      after: toStoreWarehouseDto(row!, existing.warehouse),
    });
  });
}

/**
 * Policy check used by fulfillment (Phase 5): a store may only touch a
 * warehouse it holds an active, non-revoked grant for, and the warehouse must
 * be ACTIVE. Applies in both CENTRAL and WAREHOUSE inventory modes.
 */
export async function assertStoreWarehouseAccess(
  executor: Executor,
  storeId: string,
  warehouseId: string,
): Promise<void> {
  const [row] = await executor
    .select({ status: warehouses.status })
    .from(storeWarehouseAccess)
    .innerJoin(warehouses, eq(warehouses.id, storeWarehouseAccess.warehouseId))
    .where(
      and(
        eq(storeWarehouseAccess.storeId, storeId),
        eq(storeWarehouseAccess.warehouseId, warehouseId),
        isNull(storeWarehouseAccess.revokedAt),
      ),
    )
    .limit(1);
  if (!row || row.status !== "ACTIVE") {
    throw new AppError(
      403,
      ProblemCode.WAREHOUSE_ACCESS_DENIED,
      "Warehouse access denied",
      "The store is not allowed to use that warehouse.",
    );
  }
}
