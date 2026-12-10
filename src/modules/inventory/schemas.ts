import { z } from "zod";
import { paginationQuery } from "@/server/pagination";

/**
 * Zod contracts for the inventory ledger: stock levels, manual movements,
 * tracking-mode changes, warehouse transfers and reconciliation reports.
 * Quantities are decimal strings in the variant's canonical base unit with at
 * most three fractional digits (NUMERIC(18,3)); they are never JSON numbers.
 */

export const trackingMode = z.enum(["CENTRAL", "WAREHOUSE"]);
export const stockMovementType = z.enum([
  "OPENING",
  "ADJUSTMENT",
  "TRANSFER_OUT",
  "TRANSFER_IN",
  "FULFILLMENT",
  "RETURN_RESTOCK",
  "WRITE_OFF",
  "CORRECTION",
]);
/** Movement types an operator may post directly. */
export const manualMovementType = z.enum([
  "OPENING",
  "ADJUSTMENT",
  "WRITE_OFF",
  "CORRECTION",
]);

/** 15 integer digits + 3 fractional digits fits NUMERIC(18,3). */
const signedQuantityField = z
  .string()
  .trim()
  .regex(
    /^-?\d{1,15}(?:\.\d{1,3})?$/,
    "Use a decimal string with at most 15 integer and 3 fractional digits.",
  );
export const positiveQuantityField = z
  .string()
  .trim()
  .regex(
    /^\d{1,15}(?:\.\d{1,3})?$/,
    "Use a positive decimal string with at most 15 integer and 3 fractional digits.",
  )
  .refine((value) => /[1-9]/.test(value), "Quantity must be greater than zero.");

const reasonCodeField = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_.-]+$/, "Use letters, digits, dot, dash or underscore.");
const noteField = z.string().trim().min(1).max(1000);
const quantity = z.string().describe("Decimal string, base unit, 3 fractional digits");

/* -------------------------------------------------------------------------- */
/* Stock levels                                                               */
/* -------------------------------------------------------------------------- */

export const WarehouseStockDto = z
  .object({
    warehouseId: z.uuid(),
    code: z.string(),
    name: z.string(),
    status: z.enum(["ACTIVE", "ARCHIVED"]),
    onHand: quantity,
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "WarehouseStock" });

export const VariantStockDto = z
  .object({
    variantId: z.uuid(),
    trackingMode,
    onHand: quantity,
    reserved: quantity,
    available: quantity,
    /** Per-warehouse on-hand; only authoritative in WAREHOUSE mode. */
    warehouses: z.array(WarehouseStockDto),
    /** Null when the variant has never had stock recorded. */
    updatedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "VariantStock" });

export const TrackingModeUpdate = z
  .object({
    trackingMode,
    /** Destination for existing central on-hand when switching to WAREHOUSE. */
    warehouseId: z.uuid().optional(),
    note: noteField.optional(),
  })
  .strict()
  .meta({ id: "TrackingModeUpdate" });

/* -------------------------------------------------------------------------- */
/* Movements                                                                  */
/* -------------------------------------------------------------------------- */

export const StockMovementDto = z
  .object({
    id: z.uuid(),
    variantId: z.uuid(),
    warehouseId: z.uuid().nullable(),
    movementType: stockMovementType,
    quantityDelta: quantity,
    quantityBefore: quantity,
    quantityAfter: quantity,
    sourceType: z.string().nullable(),
    sourceId: z.string().nullable(),
    reasonCode: z.string().nullable(),
    note: z.string().nullable(),
    actorId: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "StockMovement" });

export const StockMovementPage = z
  .object({
    data: z.array(StockMovementDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "StockMovementPage" });

export const StockMovementListQuery = z
  .object({
    ...paginationQuery,
    variantId: z.uuid().optional(),
    warehouseId: z.uuid().optional(),
    movementType: stockMovementType.optional(),
  })
  .strict();

export const StockAdjustmentCreate = z
  .object({
    variantId: z.uuid(),
    /** Required in WAREHOUSE mode; must be omitted in CENTRAL mode. */
    warehouseId: z.uuid().optional(),
    movementType: manualMovementType,
    quantityDelta: signedQuantityField,
    reasonCode: reasonCodeField.optional(),
    note: noteField.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const negative = value.quantityDelta.startsWith("-");
    const zero = !/[1-9]/.test(value.quantityDelta);
    if (zero) {
      ctx.addIssue({
        code: "custom",
        path: ["quantityDelta"],
        message: "quantityDelta must not be zero.",
      });
    } else if (value.movementType === "OPENING" && negative) {
      ctx.addIssue({
        code: "custom",
        path: ["quantityDelta"],
        message: "OPENING movements must be positive.",
      });
    } else if (value.movementType === "WRITE_OFF" && !negative) {
      ctx.addIssue({
        code: "custom",
        path: ["quantityDelta"],
        message: "WRITE_OFF movements must be negative.",
      });
    }
  })
  .meta({ id: "StockAdjustmentCreate" });

/* -------------------------------------------------------------------------- */
/* Warehouse transfers                                                        */
/* -------------------------------------------------------------------------- */

export const WarehouseTransferDto = z
  .object({
    id: z.uuid(),
    variantId: z.uuid(),
    fromWarehouseId: z.uuid(),
    toWarehouseId: z.uuid(),
    quantity,
    status: z.enum(["PENDING", "COMPLETED", "CANCELLED"]),
    reference: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    completedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "WarehouseTransfer" });

export const WarehouseTransferPage = z
  .object({
    data: z.array(WarehouseTransferDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "WarehouseTransferPage" });

export const WarehouseTransferCreate = z
  .object({
    variantId: z.uuid(),
    fromWarehouseId: z.uuid(),
    toWarehouseId: z.uuid(),
    quantity: positiveQuantityField,
    /** Optional client reference; unique, so retries cannot double-transfer. */
    reference: z.string().trim().min(1).max(120).optional(),
    note: noteField.optional(),
  })
  .strict()
  .refine((value) => value.fromWarehouseId !== value.toWarehouseId, {
    path: ["toWarehouseId"],
    message: "Source and destination warehouses must differ.",
  })
  .meta({ id: "WarehouseTransferCreate" });

export const WarehouseTransferListQuery = z
  .object({
    ...paginationQuery,
    variantId: z.uuid().optional(),
    /** Matches either the source or the destination warehouse. */
    warehouseId: z.uuid().optional(),
  })
  .strict();

/* -------------------------------------------------------------------------- */
/* Reconciliation                                                             */
/* -------------------------------------------------------------------------- */

export const driftKind = z.enum([
  "POOL_ON_HAND",
  "WAREHOUSE_ON_HAND",
  "RESERVED",
  "RESERVED_EXCEEDS_ON_HAND",
]);

export const InventoryDriftDto = z
  .object({
    kind: driftKind,
    variantId: z.uuid(),
    warehouseId: z.uuid().nullable(),
    /** Value recomputed from the ledgers. */
    expected: quantity,
    /** Value currently held in the projection. */
    actual: quantity,
  })
  .meta({ id: "InventoryDrift" });

export const ReconciliationReport = z
  .object({
    checkedPools: z.number().int(),
    drift: z.array(InventoryDriftDto),
    /** Continue the scan with this cursor; null when every pool was checked. */
    nextCursor: z.string().nullable(),
    asOf: z.iso.datetime(),
  })
  .meta({ id: "ReconciliationReport" });

export const ReconciliationQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(500).default(200),
    cursor: z.string().min(1).optional(),
  })
  .strict();

export const StockBalanceItemDto = z
  .object({
    variantId: z.uuid(),
    productId: z.uuid(),
    productName: z.string(),
    productSlug: z.string(),
    sku: z.string(),
    barcode: z.string().nullable(),
    baseUnitCode: z.string(),
    variantStatus: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]),
    trackingMode,
    onHand: quantity,
    reserved: quantity,
    available: quantity,
    warehouseCount: z.number().int().nonnegative(),
    updatedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "StockBalanceItem" });

export const StockBalancePage = z
  .object({
    data: z.array(StockBalanceItemDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "StockBalancePage" });

export const StockBalanceListQuery = z
  .object({
    ...paginationQuery,
    q: z.string().trim().min(1).max(200).optional(),
    trackingMode: trackingMode.optional(),
    warehouseId: z.uuid().optional(),
  })
  .strict();

export type StockAdjustmentInput = z.infer<typeof StockAdjustmentCreate>;
export type TrackingModeInput = z.infer<typeof TrackingModeUpdate>;
export type WarehouseTransferInput = z.infer<typeof WarehouseTransferCreate>;
export type StockBalanceItemShape = z.infer<typeof StockBalanceItemDto>;
