import { z } from "zod";
import { InventoryDriftDto } from "@/modules/inventory/schemas";
import { paginationQuery } from "@/server/pagination";

/**
 * Zod contracts for Phase 10 ERP migration/import batches, opening stock, and
 * migration reconciliation reports.
 */

export const IMPORT_BATCH_STATUSES = [
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
] as const;
export type ImportBatchStatus = (typeof IMPORT_BATCH_STATUSES)[number];
export const ImportBatchStatusSchema = z.enum(IMPORT_BATCH_STATUSES);

export const IMPORT_ITEM_STATUSES = [
  "PENDING",
  "MAPPED",
  "SKIPPED",
  "FAILED",
] as const;
export type ImportItemStatus = (typeof IMPORT_ITEM_STATUSES)[number];
export const ImportItemStatusSchema = z.enum(IMPORT_ITEM_STATUSES);

export const IMPORT_VALIDATION_SEVERITIES = ["INFO", "WARNING", "ERROR"] as const;
export type ImportValidationSeverity = (typeof IMPORT_VALIDATION_SEVERITIES)[number];
export const ImportValidationSeveritySchema = z.enum(IMPORT_VALIDATION_SEVERITIES);

export const IMPORT_RECONCILIATION_MAPPING_STATUSES = [
  "MATCHED",
  "UNMAPPED",
  "MISMATCHED_VARIANT",
  "SKIPPED",
  "FAILED",
] as const;
export type ImportReconciliationMappingStatus =
  (typeof IMPORT_RECONCILIATION_MAPPING_STATUSES)[number];
export const ImportReconciliationMappingStatusSchema = z.enum(
  IMPORT_RECONCILIATION_MAPPING_STATUSES,
);

export const ImportBatchOptions = z
  .object({
    upsertMappings: z.boolean().default(true),
    syncStoreProducts: z.boolean().default(true),
    importOpeningStock: z.boolean().default(true),
    skipExistingOpeningStock: z.boolean().default(true),
    failOnWarnings: z.boolean().default(false),
  })
  .strict()
  .meta({ id: "ImportBatchOptions" });

export const ImportItemInput = z
  .object({
    rawPayload: z.record(z.string(), z.unknown()),
    variantId: z.uuid().optional(),
    warehouseId: z.uuid().optional(),
    openingStockOverride: z.string().trim().min(1).max(32).optional(),
  })
  .strict()
  .meta({ id: "ImportItemInput" });

export const ImportBatchCreate = z
  .object({
    dryRun: z.boolean().default(true),
    sourceFilename: z.string().trim().min(1).max(255).nullable().optional(),
    notes: z.string().trim().min(1).max(1000).nullable().optional(),
    defaultWarehouseId: z.uuid().nullable().optional(),
    options: ImportBatchOptions.optional(),
    items: z.array(ImportItemInput).min(1).max(500),
  })
  .strict()
  .meta({ id: "ImportBatchCreate" });

export const ImportItemOverrideInput = z
  .object({
    externalProductId: z.string().trim().min(1).max(255),
    variantId: z.uuid().optional(),
    warehouseId: z.uuid().optional(),
    openingStockOverride: z.string().trim().min(1).max(32).optional(),
  })
  .strict()
  .meta({ id: "ImportItemOverrideInput" });

export const ImportBatchExecute = z
  .object({
    notes: z.string().trim().min(1).max(1000).nullable().optional(),
    defaultWarehouseId: z.uuid().nullable().optional(),
    options: ImportBatchOptions.optional(),
    itemOverrides: z.array(ImportItemOverrideInput).max(500).optional(),
  })
  .strict()
  .meta({ id: "ImportBatchExecute" });

export const ImportBatchListQuery = z
  .object({
    ...paginationQuery,
    dryRun: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
    status: ImportBatchStatusSchema.optional(),
  })
  .strict();

export const ImportValidationResultDto = z
  .object({
    id: z.uuid(),
    batchId: z.uuid(),
    itemId: z.uuid().nullable(),
    severity: ImportValidationSeveritySchema,
    code: z.string(),
    message: z.string(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "ImportValidationResult" });

export const ImportBatchItemDto = z
  .object({
    id: z.uuid(),
    batchId: z.uuid(),
    externalProductId: z.string(),
    rawPayload: z.record(z.string(), z.unknown()),
    mappedVariantId: z.uuid().nullable(),
    status: ImportItemStatusSchema,
    error: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "ImportBatchItem" });

export const ImportBatchSummaryDto = z
  .object({
    totalItems: z.number().int().nonnegative(),
    mappedItems: z.number().int().nonnegative(),
    skippedItems: z.number().int().nonnegative(),
    failedItems: z.number().int().nonnegative(),
    warningCount: z.number().int().nonnegative(),
    errorCount: z.number().int().nonnegative(),
    mappingsUpserted: z.number().int().nonnegative(),
    storeProductsSynced: z.number().int().nonnegative(),
    openingMovementsPosted: z.number().int().nonnegative(),
  })
  .meta({ id: "ImportBatchSummary" });

export const ImportBatchDto = z
  .object({
    id: z.uuid(),
    clientId: z.uuid(),
    dryRun: z.boolean(),
    status: ImportBatchStatusSchema,
    sourceFilename: z.string().nullable(),
    startedAt: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
    createdBy: z.string().nullable(),
    notes: z.string().nullable(),
    createdAt: z.iso.datetime(),
    summary: ImportBatchSummaryDto,
  })
  .meta({ id: "ImportBatch" });

export const ImportBatchPage = z
  .object({
    data: z.array(ImportBatchDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "ImportBatchPage" });

export const ImportBatchDetailDto = ImportBatchDto.extend({
  items: z.array(ImportBatchItemDto),
  validationResults: z.array(ImportValidationResultDto),
}).meta({ id: "ImportBatchDetail" });

export const ImportReconciliationItemDto = z
  .object({
    itemId: z.uuid(),
    externalProductId: z.string(),
    productName: z.string().nullable(),
    itemStatus: ImportItemStatusSchema,
    mappedVariantId: z.uuid().nullable(),
    mappingStatus: ImportReconciliationMappingStatusSchema,
    legacyPrice: z.string().nullable(),
    invexaPrice: z.string().nullable(),
    priceMatch: z.boolean().nullable(),
    storeProductEnabled: z.boolean().nullable(),
    legacyRawInStock: z.string().nullable(),
    expectedOpeningStock: z.string().nullable(),
    batchOpeningPosted: z.string(),
    invexaOnHand: z.string().nullable(),
    stockDelta: z.string().nullable(),
    stockMatch: z.boolean().nullable(),
    trackingMode: z.enum(["CENTRAL", "WAREHOUSE"]).nullable(),
    issues: z.array(ImportValidationResultDto),
  })
  .meta({ id: "ImportReconciliationItem" });

export const ImportReconciliationSummaryDto = z
  .object({
    totalItems: z.number().int().nonnegative(),
    mappedItems: z.number().int().nonnegative(),
    skippedItems: z.number().int().nonnegative(),
    failedItems: z.number().int().nonnegative(),
    activeMappingsMatched: z.number().int().nonnegative(),
    priceMatchedCount: z.number().int().nonnegative(),
    priceMismatchCount: z.number().int().nonnegative(),
    stockMatchedCount: z.number().int().nonnegative(),
    stockMismatchCount: z.number().int().nonnegative(),
    negativeLegacyStockCount: z.number().int().nonnegative(),
    totalLegacyOpeningStock: z.string(),
    totalBatchOpeningPosted: z.string(),
    totalInvexaOnHand: z.string(),
    ledgerDriftCount: z.number().int().nonnegative(),
  })
  .meta({ id: "ImportReconciliationSummary" });

export const ImportReconciliationReportDto = z
  .object({
    batchId: z.uuid(),
    clientId: z.uuid(),
    storeId: z.uuid(),
    erpKey: z.string(),
    dryRun: z.boolean(),
    status: ImportBatchStatusSchema,
    currency: z.string(),
    asOf: z.iso.datetime(),
    summary: ImportReconciliationSummaryDto,
    items: z.array(ImportReconciliationItemDto),
    ledgerDrift: z.array(InventoryDriftDto),
  })
  .meta({ id: "ImportReconciliationReport" });

export type ImportBatchOptionsInput = z.infer<typeof ImportBatchOptions>;
export type ImportItemInputShape = z.infer<typeof ImportItemInput>;
export type ImportBatchCreateInput = z.infer<typeof ImportBatchCreate>;
export type ImportItemOverrideInputShape = z.infer<typeof ImportItemOverrideInput>;
export type ImportBatchExecuteInput = z.infer<typeof ImportBatchExecute>;
export type ImportBatchListQueryInput = z.infer<typeof ImportBatchListQuery>;
export type ImportValidationResultDtoShape = z.infer<typeof ImportValidationResultDto>;
export type ImportBatchItemDtoShape = z.infer<typeof ImportBatchItemDto>;
export type ImportBatchSummaryDtoShape = z.infer<typeof ImportBatchSummaryDto>;
export type ImportBatchDtoShape = z.infer<typeof ImportBatchDto>;
export type ImportBatchDetailDtoShape = z.infer<typeof ImportBatchDetailDto>;
export type ImportReconciliationItemDtoShape = z.infer<typeof ImportReconciliationItemDto>;
export type ImportReconciliationSummaryDtoShape = z.infer<typeof ImportReconciliationSummaryDto>;
export type ImportReconciliationReportDtoShape = z.infer<typeof ImportReconciliationReportDto>;
