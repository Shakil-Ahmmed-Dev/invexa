import { pgEnum } from "drizzle-orm/pg-core";

export const storeStatus = pgEnum("store_status", ["ACTIVE", "ARCHIVED"]);
export const catalogStatus = pgEnum("catalog_status", ["DRAFT", "ACTIVE", "ARCHIVED"]);
export const warehouseStatus = pgEnum("warehouse_status", ["ACTIVE", "ARCHIVED"]);
export const integrationStatus = pgEnum("integration_status", ["ACTIVE", "REVOKED", "ARCHIVED"]);
export const mappingStatus = pgEnum("mapping_status", ["ACTIVE", "IGNORED", "ARCHIVED"]);
export const importBatchStatus = pgEnum("import_batch_status", [
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
]);
export const importItemStatus = pgEnum("import_item_status", [
  "PENDING",
  "MAPPED",
  "SKIPPED",
  "FAILED",
]);
export const validationSeverity = pgEnum("validation_severity", ["INFO", "WARNING", "ERROR"]);
export const trackingMode = pgEnum("inventory_tracking_mode", ["CENTRAL", "WAREHOUSE"]);
export const measurementDimension = pgEnum("measurement_dimension", [
  "COUNT",
  "MASS",
  "VOLUME",
  "LENGTH",
]);
export const userRole = pgEnum("user_role", ["OWNER", "ADMIN", "STORE_MANAGER", "VIEWER"]);
export const storeRole = pgEnum("store_role", ["STORE_MANAGER", "VIEWER"]);
export const reservationPolicy = pgEnum("reservation_policy", ["MANUAL", "AUTOMATIC", "HYBRID"]);
export const reservationStatus = pgEnum("reservation_status", [
  "ACTIVE",
  "PARTIALLY_FULFILLED",
  "FULFILLED",
  "CANCELLED",
  "EXPIRED",
]);
export const reservationItemStatus = pgEnum("reservation_item_status", [
  "ACTIVE",
  "PARTIALLY_FULFILLED",
  "FULFILLED",
  "CANCELLED",
  "EXPIRED",
]);
export const reservationEventType = pgEnum("reservation_event_type", [
  "RESERVED",
  "FULFILLED",
  "RELEASED",
  "EXPIRED",
]);
export const stockMovementType = pgEnum("stock_movement_type", [
  "OPENING",
  "ADJUSTMENT",
  "TRANSFER_OUT",
  "TRANSFER_IN",
  "FULFILLMENT",
  "RETURN_RESTOCK",
  "WRITE_OFF",
  "CORRECTION",
]);
export const transferStatus = pgEnum("warehouse_transfer_status", [
  "PENDING",
  "COMPLETED",
  "CANCELLED",
]);
export const returnDisposition = pgEnum("return_disposition", ["RESTOCK", "WRITE_OFF"]);
export const idempotencyStatus = pgEnum("idempotency_status", ["IN_PROGRESS", "COMPLETED"]);
export const deliveryStatus = pgEnum("delivery_status", [
  "PENDING",
  "DELIVERED",
  "FAILED",
  "DEAD_LETTER",
]);
