import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { productVariants } from "./catalog";
import { uuidV7PrimaryKey } from "./ids";
import {
  reservationEventType,
  reservationItemStatus,
  reservationPolicy,
  reservationStatus,
  returnDisposition,
} from "./enums";
import { warehouses } from "./inventory";
import { stores } from "./platform";

export const reservations = pgTable(
  "reservations",
  {
    id: uuidV7PrimaryKey(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    externalOrderId: text("external_order_id").notNull(),
    status: reservationStatus("status").notNull().default("ACTIVE"),
    policyType: reservationPolicy("policy_type").notNull().default("MANUAL"),
    ttlSeconds: integer("ttl_seconds"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    policySnapshot: jsonb("policy_snapshot").$type<Record<string, unknown>>(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reservations_store_order_unique").on(t.storeId, t.externalOrderId),
    index("reservations_expiry_idx").on(t.expiresAt),
    // Lazy expiry and the sweeper scan only open reservations that can expire.
    index("reservations_open_expiry_idx")
      .on(t.expiresAt)
      .where(
        sql`${t.status} IN ('ACTIVE','PARTIALLY_FULFILLED') AND ${t.expiresAt} IS NOT NULL`,
      ),
    index("reservations_store_created_idx").on(t.storeId, t.createdAt, t.id),
    check(
      "reservations_manual_has_no_expiry",
      sql`${t.policyType} <> 'MANUAL' OR ${t.expiresAt} IS NULL`,
    ),
    check(
      "reservations_automatic_has_expiry",
      sql`${t.policyType} NOT IN ('AUTOMATIC','HYBRID') OR ${t.expiresAt} IS NOT NULL`,
    ),
  ],
);

export const reservationItems = pgTable(
  "reservation_items",
  {
    id: uuidV7PrimaryKey(),
    reservationId: uuid("reservation_id")
      .notNull()
      .references(() => reservations.id, { onDelete: "restrict" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    requestedQuantity: numeric("requested_quantity", { precision: 18, scale: 3 }).notNull(),
    fulfilledQuantity: numeric("fulfilled_quantity", { precision: 18, scale: 3 })
      .notNull()
      .default("0"),
    releasedQuantity: numeric("released_quantity", { precision: 18, scale: 3 })
      .notNull()
      .default("0"),
    status: reservationItemStatus("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reservation_items_reservation_idx").on(t.reservationId),
    // One line per variant per reservation; also serves variant -> reservation lookups.
    uniqueIndex("reservation_items_reservation_variant_unique").on(t.reservationId, t.variantId),
    index("reservation_items_variant_idx").on(t.variantId),
    check("reservation_items_requested_positive", sql`${t.requestedQuantity} > 0`),
    check(
      "reservation_items_quantities_nonnegative",
      sql`${t.fulfilledQuantity} >= 0 AND ${t.releasedQuantity} >= 0`,
    ),
    check(
      "reservation_items_quantities_within_requested",
      sql`${t.fulfilledQuantity} + ${t.releasedQuantity} <= ${t.requestedQuantity}`,
    ),
  ],
);

export const reservationEvents = pgTable(
  "reservation_events",
  {
    id: uuidV7PrimaryKey(),
    reservationItemId: uuid("reservation_item_id")
      .notNull()
      .references(() => reservationItems.id, { onDelete: "restrict" }),
    eventType: reservationEventType("event_type").notNull(),
    quantity: numeric("quantity", { precision: 18, scale: 3 }).notNull(),
    reservedBefore: numeric("reserved_before", { precision: 18, scale: 3 }).notNull(),
    reservedAfter: numeric("reserved_after", { precision: 18, scale: 3 }).notNull(),
    relatedStockMovementId: uuid("related_stock_movement_id"),
    sourceType: text("source_type"),
    sourceId: text("source_id"),
    actorId: text("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reservation_events_item_idx").on(t.reservationItemId, t.createdAt),
    check("reservation_events_quantity_positive", sql`${t.quantity} > 0`),
    check(
      "reservation_events_reserved_nonnegative",
      sql`${t.reservedBefore} >= 0 AND ${t.reservedAfter} >= 0`,
    ),
  ],
);

export const reservationFulfillments = pgTable(
  "reservation_fulfillments",
  {
    id: uuidV7PrimaryKey(),
    reservationId: uuid("reservation_id")
      .notNull()
      .references(() => reservations.id, { onDelete: "restrict" }),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    externalReference: text("external_reference").notNull(),
    warehouseId: uuid("warehouse_id").references(() => warehouses.id, { onDelete: "restrict" }),
    fulfilledAt: timestamp("fulfilled_at", { withTimezone: true }).notNull().defaultNow(),
    actorId: text("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reservation_fulfillments_store_ref_unique").on(t.storeId, t.externalReference),
    index("reservation_fulfillments_reservation_idx").on(t.reservationId),
  ],
);

export const reservationFulfillmentItems = pgTable(
  "reservation_fulfillment_items",
  {
    id: uuidV7PrimaryKey(),
    fulfillmentId: uuid("fulfillment_id")
      .notNull()
      .references(() => reservationFulfillments.id, { onDelete: "restrict" }),
    reservationItemId: uuid("reservation_item_id")
      .notNull()
      .references(() => reservationItems.id, { onDelete: "restrict" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    warehouseId: uuid("warehouse_id").references(() => warehouses.id, { onDelete: "restrict" }),
    quantity: numeric("quantity", { precision: 18, scale: 3 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("reservation_fulfillment_items_positive", sql`${t.quantity} > 0`),
    index("reservation_fulfillment_items_fulfillment_idx").on(t.fulfillmentId),
  ],
);

export const stockReturns = pgTable(
  "stock_returns",
  {
    id: uuidV7PrimaryKey(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    fulfillmentId: uuid("fulfillment_id").references(() => reservationFulfillments.id, {
      onDelete: "restrict",
    }),
    quantity: numeric("quantity", { precision: 18, scale: 3 }).notNull(),
    disposition: returnDisposition("disposition").notNull(),
    reasonCode: text("reason_code").notNull(),
    note: text("note"),
    externalOrderId: text("external_order_id"),
    actorId: text("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("stock_returns_quantity_positive", sql`${t.quantity} > 0`),
    index("stock_returns_store_idx").on(t.storeId, t.createdAt),
  ],
);


