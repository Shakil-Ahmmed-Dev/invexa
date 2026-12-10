import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { productVariants } from "./catalog";
import { uuidV7PrimaryKey } from "./ids";
import { stockMovementType, trackingMode, transferStatus, warehouseStatus } from "./enums";
import { stores } from "./platform";

export const warehouses = pgTable("warehouses", {
  id: uuidV7PrimaryKey(),
  name: text("name").notNull(),
  code: text("code").notNull().unique(),
  status: warehouseStatus("status").notNull().default("ACTIVE"),
  timezone: text("timezone").notNull().default("Asia/Dhaka"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
});

export const storeWarehouseAccess = pgTable(
  "store_warehouse_access",
  {
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    warehouseId: uuid("warehouse_id")
      .notNull()
      .references(() => warehouses.id, { onDelete: "restrict" }),
    priority: integer("priority").notNull().default(0),
    isDefault: boolean("is_default").notNull().default(false),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.storeId, t.warehouseId] }),
    uniqueIndex("store_warehouse_access_one_default")
      .on(t.storeId)
      .where(sql`${t.isDefault} = true AND ${t.revokedAt} IS NULL`),
  ],
);

/**
 * Per-variant inventory anchor. Holds the global reserved quantity and, in
 * CENTRAL mode, the authoritative on-hand quantity. In WAREHOUSE mode on-hand
 * lives in warehouse_stock and this row is the lock anchor/projection.
 */
export const stockPools = pgTable(
  "stock_pools",
  {
    variantId: uuid("variant_id")
      .primaryKey()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    trackingMode: trackingMode("tracking_mode").notNull().default("CENTRAL"),
    onHandQuantity: numeric("on_hand_quantity", { precision: 18, scale: 3 }),
    reservedQuantity: numeric("reserved_quantity", { precision: 18, scale: 3 })
      .notNull()
      .default("0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("stock_pools_reserved_nonnegative", sql`${t.reservedQuantity} >= 0`),
    check(
      "stock_pools_on_hand_nonnegative",
      sql`${t.onHandQuantity} IS NULL OR ${t.onHandQuantity} >= 0`,
    ),
    check(
      "stock_pools_reserved_lte_on_hand",
      sql`${t.onHandQuantity} IS NULL OR ${t.reservedQuantity} <= ${t.onHandQuantity}`,
    ),
  ],
);

export const warehouseStock = pgTable(
  "warehouse_stock",
  {
    warehouseId: uuid("warehouse_id")
      .notNull()
      .references(() => warehouses.id, { onDelete: "restrict" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    onHandQuantity: numeric("on_hand_quantity", { precision: 18, scale: 3 })
      .notNull()
      .default("0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.warehouseId, t.variantId] }),
    check("warehouse_stock_on_hand_nonnegative", sql`${t.onHandQuantity} >= 0`),
  ],
);

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: uuidV7PrimaryKey(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    warehouseId: uuid("warehouse_id").references(() => warehouses.id, { onDelete: "restrict" }),
    movementType: stockMovementType("movement_type").notNull(),
    quantityDelta: numeric("quantity_delta", { precision: 18, scale: 3 }).notNull(),
    quantityBefore: numeric("quantity_before", { precision: 18, scale: 3 }).notNull(),
    quantityAfter: numeric("quantity_after", { precision: 18, scale: 3 }).notNull(),
    sourceType: text("source_type"),
    sourceId: text("source_id"),
    reasonCode: text("reason_code"),
    note: text("note"),
    actorId: text("actor_id"),
    idempotencyReference: text("idempotency_reference"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("stock_movements_variant_created_idx").on(t.variantId, t.createdAt),
    index("stock_movements_source_idx").on(t.sourceType, t.sourceId),
    check(
      "stock_movements_quantities_nonnegative",
      sql`${t.quantityBefore} >= 0 AND ${t.quantityAfter} >= 0`,
    ),
    check(
      "stock_movements_delta_consistent",
      sql`${t.quantityBefore} + ${t.quantityDelta} = ${t.quantityAfter}`,
    ),
  ],
);

export const warehouseTransfers = pgTable(
  "warehouse_transfers",
  {
    id: uuidV7PrimaryKey(),
    fromWarehouseId: uuid("from_warehouse_id")
      .notNull()
      .references(() => warehouses.id, { onDelete: "restrict" }),
    toWarehouseId: uuid("to_warehouse_id")
      .notNull()
      .references(() => warehouses.id, { onDelete: "restrict" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    quantity: numeric("quantity", { precision: 18, scale: 3 }).notNull(),
    status: transferStatus("status").notNull().default("PENDING"),
    reference: text("reference").unique(),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    check("warehouse_transfers_distinct_warehouses", sql`${t.fromWarehouseId} <> ${t.toWarehouseId}`),
    check("warehouse_transfers_positive_quantity", sql`${t.quantity} > 0`),
  ],
);


