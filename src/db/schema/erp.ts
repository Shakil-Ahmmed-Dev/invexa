import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { productVariants } from "./catalog";
import { uuidV7PrimaryKey } from "./ids";
import {
  importBatchStatus,
  importItemStatus,
  mappingStatus,
  validationSeverity,
} from "./enums";
import { integrationClients } from "./platform";

export const erpProductMappings = pgTable(
  "erp_product_mappings",
  {
    id: uuidV7PrimaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => integrationClients.id, { onDelete: "restrict" }),
    externalProductId: text("external_product_id").notNull(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    externalSku: text("external_sku"),
    barcode: text("barcode"),
    mappingSource: text("mapping_source").notNull(),
    status: mappingStatus("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("erp_product_mappings_client_external_unique").on(
      t.clientId,
      t.externalProductId,
    ),
    index("erp_product_mappings_variant_idx").on(t.variantId),
  ],
);

export const importBatches = pgTable(
  "import_batches",
  {
    id: uuidV7PrimaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => integrationClients.id, { onDelete: "restrict" }),
    dryRun: boolean("dry_run").notNull().default(true),
    status: importBatchStatus("status").notNull().default("PENDING"),
    sourceFilename: text("source_filename"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdBy: text("created_by"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("import_batches_client_idx").on(t.clientId, t.createdAt)],
);

export const importBatchItems = pgTable(
  "import_batch_items",
  {
    id: uuidV7PrimaryKey(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => importBatches.id, { onDelete: "restrict" }),
    externalProductId: text("external_product_id").notNull(),
    rawPayload: jsonb("raw_payload").$type<Record<string, unknown>>().notNull(),
    mappedVariantId: uuid("mapped_variant_id").references(() => productVariants.id, {
      onDelete: "restrict",
    }),
    status: importItemStatus("status").notNull().default("PENDING"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("import_batch_items_batch_idx").on(t.batchId)],
);

export const importValidationResults = pgTable("import_validation_results", {
  id: uuidV7PrimaryKey(),
  batchId: uuid("batch_id")
    .notNull()
    .references(() => importBatches.id, { onDelete: "restrict" }),
  itemId: uuid("item_id").references(() => importBatchItems.id, { onDelete: "restrict" }),
  severity: validationSeverity("severity").notNull(),
  code: text("code").notNull(),
  message: text("message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

