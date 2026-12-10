import Decimal from "decimal.js";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import {
  auditLog,
  erpProductMappings,
  importBatches,
  importBatchItems,
  importValidationResults,
  integrationClients,
  productVariants,
  stockMovements,
  stockPools,
  storeProducts,
  stores,
  storeSettings,
  storeWarehouseAccess,
  warehouses,
} from "@/db/schema";
import { formatQuantity, parseQuantity } from "@/lib/quantity";
import { requireErpAdapter } from "@/modules/erp/adapters/registry";
import { extractMongoId } from "@/modules/erp/adapters/mongo-erp";
import type { ErpValidationIssueShape, NormalizedErpProductShape } from "@/modules/erp/schemas";
import { lockIntegrationClient } from "@/modules/integrations/clients";
import { checkVariantLedgerDrift } from "@/modules/inventory/reconciliation";
import {
  assertWithinRange,
  insertMovement,
  lockPool,
  lockWarehouseStock,
  MAX_QUANTITY,
  q,
  setWarehouseStock,
  shareWarehouse,
} from "@/modules/inventory/stock";
import { attemptDeliveriesBestEffort } from "@/modules/outbox/delivery";
import { emitOutboxEvent } from "@/modules/outbox/events";
import { assertStoreWarehouseAccess } from "@/modules/stores/warehouses";
import { recordAudit, type Actor } from "@/server/audit";
import { getDb, getSql, type Executor } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  ImportBatchOptions,
  type ImportBatchCreateInput,
  type ImportBatchDetailDtoShape,
  type ImportBatchDtoShape,
  type ImportBatchExecuteInput,
  type ImportBatchItemDtoShape,
  type ImportBatchListQueryInput,
  type ImportBatchOptionsInput,
  type ImportBatchStatus,
  type ImportItemInputShape,
  type ImportItemOverrideInputShape,
  type ImportItemStatus,
  type ImportReconciliationItemDtoShape,
  type ImportReconciliationMappingStatus,
  type ImportReconciliationReportDtoShape,
  type ImportValidationResultDtoShape,
  type ImportValidationSeverity,
} from "./schemas";
import { minorUnitsToDecimalString } from "@/lib/money";

type BatchRow = typeof importBatches.$inferSelect;
type BatchItemRow = typeof importBatchItems.$inferSelect;
type ValidationRow = typeof importValidationResults.$inferSelect;
type MappingRow = typeof erpProductMappings.$inferSelect;

interface PlannedIssue {
  severity: ImportValidationSeverity;
  code: string;
  message: string;
}

interface PlannedImportItem {
  index: number;
  externalProductId: string;
  rawPayload: Record<string, unknown>;
  mappedVariantId: string | null;
  status: ImportItemStatus;
  error: string | null;
  issues: PlannedIssue[];
  normalized: NormalizedErpProductShape | null;
  openingQuantity: Decimal | null;
  targetWarehouseId: string | null;
  trackingMode: "CENTRAL" | "WAREHOUSE";
  explicitVariantId: string | undefined;
}

function batchNotFound(batchId: string): AppError {
  return new AppError(
    404,
    ProblemCode.NOT_FOUND,
    "Import batch not found",
    `No import batch exists with id "${batchId}" for this integration client.`,
  );
}

function clientNotFound(clientId: string): AppError {
  return new AppError(
    404,
    ProblemCode.NOT_FOUND,
    "Integration client not found",
    `No integration client exists with id "${clientId}".`,
  );
}

function toBatchItemDto(row: BatchItemRow): ImportBatchItemDtoShape {
  return {
    id: row.id,
    batchId: row.batchId,
    externalProductId: row.externalProductId,
    rawPayload: row.rawPayload,
    mappedVariantId: row.mappedVariantId,
    status: row.status,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
  };
}

function toValidationResultDto(row: ValidationRow): ImportValidationResultDtoShape {
  return {
    id: row.id,
    batchId: row.batchId,
    itemId: row.itemId,
    severity: row.severity,
    code: row.code,
    message: row.message,
    createdAt: row.createdAt.toISOString(),
  };
}

function toBatchDto(
  row: BatchRow,
  summary: ImportBatchDtoShape["summary"],
): ImportBatchDtoShape {
  return {
    id: row.id,
    clientId: row.clientId,
    dryRun: row.dryRun,
    status: row.status,
    sourceFilename: row.sourceFilename,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    createdBy: row.createdBy,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    summary,
  };
}

function extractExternalIdFallback(
  rawPayload: Record<string, unknown>,
  index: number,
): string {
  const mongoId = extractMongoId(rawPayload._id);
  if (mongoId) return mongoId;
  if (typeof rawPayload.externalProductId === "string") {
    const trimmed = rawPayload.externalProductId.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return `<missing:#${index}>`;
}

function toPlannedIssue(issue: ErpValidationIssueShape): PlannedIssue {
  return {
    severity: issue.severity,
    code: issue.code,
    message: issue.message,
  };
}

function parseOpeningOverride(rawValue: string): {
  quantity: Decimal | null;
  error: PlannedIssue | null;
} {
  try {
    const parsed = parseQuantity(rawValue);
    if (parsed.isNegative()) {
      return {
        quantity: null,
        error: {
          severity: "ERROR",
          code: "INVALID_OPENING_STOCK_OVERRIDE",
          message: "openingStockOverride must be non-negative.",
        },
      };
    }
    if (parsed.gt(MAX_QUANTITY)) {
      return {
        quantity: null,
        error: {
          severity: "ERROR",
          code: "QUANTITY_OUT_OF_RANGE",
          message: "openingStockOverride exceeds the supported NUMERIC(18,3) range.",
        },
      };
    }
    return { quantity: parsed, error: null };
  } catch (err) {
    return {
      quantity: null,
      error: {
        severity: "ERROR",
        code: "INVALID_OPENING_STOCK_OVERRIDE",
        message: err instanceof Error ? err.message : "Invalid openingStockOverride.",
      },
    };
  }
}

async function loadBatchSummaries(
  executor: Executor,
  batches: BatchRow[],
): Promise<Map<string, ImportBatchDtoShape["summary"]>> {
  const summaries = new Map<string, ImportBatchDtoShape["summary"]>();
  if (batches.length === 0) return summaries;

  const batchIds = batches.map((b) => b.id);

  const [itemCounts, validationCounts, movementCounts, auditRows] = await Promise.all([
    executor
      .select({
        batchId: importBatchItems.batchId,
        status: importBatchItems.status,
        count: sql<number>`count(*)::int`,
      })
      .from(importBatchItems)
      .where(inArray(importBatchItems.batchId, batchIds))
      .groupBy(importBatchItems.batchId, importBatchItems.status),
    executor
      .select({
        batchId: importValidationResults.batchId,
        severity: importValidationResults.severity,
        count: sql<number>`count(*)::int`,
      })
      .from(importValidationResults)
      .where(inArray(importValidationResults.batchId, batchIds))
      .groupBy(importValidationResults.batchId, importValidationResults.severity),
    executor
      .select({
        sourceId: stockMovements.sourceId,
        count: sql<number>`count(*)::int`,
      })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.sourceType, "import_batch"),
          eq(stockMovements.movementType, "OPENING"),
          inArray(stockMovements.sourceId, batchIds),
        ),
      )
      .groupBy(stockMovements.sourceId),
    executor
      .select({
        entityId: auditLog.entityId,
        after: auditLog.after,
      })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "import_batch"),
          eq(auditLog.action, "import_batch.executed"),
          inArray(auditLog.entityId, batchIds),
        ),
      ),
  ]);

  const auditMap = new Map<string, { mappingsUpserted: number; storeProductsSynced: number }>();
  for (const row of auditRows) {
    if (!row.entityId || !row.after) continue;
    const summaryObj =
      typeof row.after.summary === "object" && row.after.summary !== null
        ? (row.after.summary as Record<string, unknown>)
        : row.after;
    const mappingsUpserted =
      typeof summaryObj.mappingsUpserted === "number" ? summaryObj.mappingsUpserted : 0;
    const storeProductsSynced =
      typeof summaryObj.storeProductsSynced === "number"
        ? summaryObj.storeProductsSynced
        : 0;
    auditMap.set(row.entityId, { mappingsUpserted, storeProductsSynced });
  }

  for (const batch of batches) {
    const audit = auditMap.get(batch.id);
    summaries.set(batch.id, {
      totalItems: 0,
      mappedItems: 0,
      skippedItems: 0,
      failedItems: 0,
      warningCount: 0,
      errorCount: 0,
      mappingsUpserted: audit?.mappingsUpserted ?? 0,
      storeProductsSynced: audit?.storeProductsSynced ?? 0,
      openingMovementsPosted: 0,
    });
  }

  for (const row of itemCounts) {
    const summary = summaries.get(row.batchId);
    if (!summary) continue;
    summary.totalItems += row.count;
    if (row.status === "MAPPED") summary.mappedItems += row.count;
    else if (row.status === "SKIPPED") summary.skippedItems += row.count;
    else if (row.status === "FAILED") summary.failedItems += row.count;
  }

  for (const row of validationCounts) {
    const summary = summaries.get(row.batchId);
    if (!summary) continue;
    if (row.severity === "WARNING") summary.warningCount += row.count;
    else if (row.severity === "ERROR") summary.errorCount += row.count;
  }

  for (const row of movementCounts) {
    if (!row.sourceId) continue;
    const summary = summaries.get(row.sourceId);
    if (!summary) continue;
    summary.openingMovementsPosted = row.count;
  }

  return summaries;
}

export async function createImportBatch(
  actor: Actor,
  clientId: string,
  input: ImportBatchCreateInput,
): Promise<ImportBatchDetailDtoShape> {
  const options: ImportBatchOptionsInput = ImportBatchOptions.parse(input.options ?? {});
  const deliveryIds: string[] = [];

  const result = await getDb().transaction(async (tx) => {
    const client = await lockIntegrationClient(tx, clientId, "share");
    if (client.status === "ARCHIVED") {
      throw new AppError(
        409,
        ProblemCode.INTEGRATION_CLIENT_ARCHIVED,
        "Integration client archived",
        "Archived integration clients cannot run import batches.",
      );
    }

    const adapter = requireErpAdapter(client.erpKey);

    const [store] = await tx
      .select()
      .from(stores)
      .where(eq(stores.id, client.storeId))
      .limit(1);
    if (!store) {
      throw new AppError(
        404,
        ProblemCode.NOT_FOUND,
        "Store not found",
        `No store exists with id "${client.storeId}".`,
      );
    }
    if (store.status === "ARCHIVED") {
      throw new AppError(
        409,
        ProblemCode.STORE_ARCHIVED,
        "Store archived",
        "Archived stores cannot run import batches.",
      );
    }

    const settingsQuery = tx
      .select()
      .from(storeSettings)
      .where(eq(storeSettings.storeId, client.storeId))
      .limit(1);
    const [settings] = !input.dryRun ? await settingsQuery.for("share") : await settingsQuery;
    if (!settings) {
      throw new AppError(
        409,
        ProblemCode.STORE_SETTINGS_MISSING,
        "Store settings missing",
        "The store has no settings row, so its selling currency is unknown.",
      );
    }
    const currency = settings.currencyCode;

    // Preload existing mappings, referenced variants, warehouses, and pools.
    const existingMappingsRows = await tx
      .select()
      .from(erpProductMappings)
      .where(eq(erpProductMappings.clientId, clientId));
    const mappingsByExternalId = new Map<string, MappingRow>(
      existingMappingsRows.map((row) => [row.externalProductId, row]),
    );

    const candidateVariantIds = new Set<string>();
    for (const item of input.items) {
      if (item.variantId) candidateVariantIds.add(item.variantId);
    }
    for (const mapping of existingMappingsRows) {
      if (mapping.status === "ACTIVE") {
        candidateVariantIds.add(mapping.variantId);
      }
    }

    const variantIdList = [...candidateVariantIds];
    const validVariantIds = new Set<string>();
    const poolModeByVariant = new Map<string, "CENTRAL" | "WAREHOUSE">();
    const existingOpeningKeys = new Set<string>();

    if (variantIdList.length > 0) {
      const [variantRows, poolRows, openingRows] = await Promise.all([
        tx
          .select({ id: productVariants.id })
          .from(productVariants)
          .where(inArray(productVariants.id, variantIdList)),
        tx
          .select({
            variantId: stockPools.variantId,
            trackingMode: stockPools.trackingMode,
          })
          .from(stockPools)
          .where(inArray(stockPools.variantId, variantIdList)),
        tx
          .select({
            variantId: stockMovements.variantId,
            warehouseId: stockMovements.warehouseId,
          })
          .from(stockMovements)
          .where(
            and(
              inArray(stockMovements.variantId, variantIdList),
              eq(stockMovements.movementType, "OPENING"),
            ),
          ),
      ]);

      for (const v of variantRows) validVariantIds.add(v.id);
      for (const p of poolRows) poolModeByVariant.set(p.variantId, p.trackingMode);
      for (const m of openingRows) {
        existingOpeningKeys.add(`${m.variantId}:${m.warehouseId ?? "CENTRAL"}`);
      }
    }

    const candidateWarehouseIds = new Set<string>();
    if (input.defaultWarehouseId) candidateWarehouseIds.add(input.defaultWarehouseId);
    for (const item of input.items) {
      if (item.warehouseId) candidateWarehouseIds.add(item.warehouseId);
    }

    const warehouseStatusMap = new Map<string, "ACTIVE" | "ARCHIVED">();
    const grantedWarehouseIds = new Set<string>();
    if (candidateWarehouseIds.size > 0) {
      const whIds = [...candidateWarehouseIds];
      const [whRows, grantRows] = await Promise.all([
        tx
          .select({ id: warehouses.id, status: warehouses.status })
          .from(warehouses)
          .where(inArray(warehouses.id, whIds)),
        tx
          .select({ warehouseId: storeWarehouseAccess.warehouseId })
          .from(storeWarehouseAccess)
          .where(
            and(
              eq(storeWarehouseAccess.storeId, client.storeId),
              inArray(storeWarehouseAccess.warehouseId, whIds),
              sql`${storeWarehouseAccess.revokedAt} IS NULL`,
            ),
          ),
      ]);
      for (const wh of whRows) warehouseStatusMap.set(wh.id, wh.status);
      for (const g of grantRows) grantedWarehouseIds.add(g.warehouseId);
    }

    // Validate all items and construct planned execution records.
    const seenExternalIds = new Set<string>();
    const seenMappedVariants = new Set<string>();
    const plannedItems: PlannedImportItem[] = [];

    for (let index = 0; index < input.items.length; index += 1) {
      const item = input.items[index]!;
      const normResult = adapter.normalizeProduct(item.rawPayload, { currency });
      const normalized = normResult.normalized;
      const externalProductId =
        normalized?.externalProductId ?? extractExternalIdFallback(item.rawPayload, index);

      const issues: PlannedIssue[] = normResult.issues.map(toPlannedIssue);

      if (seenExternalIds.has(externalProductId)) {
        issues.push({
          severity: "ERROR",
          code: "DUPLICATE_EXTERNAL_PRODUCT_ID",
          message: `Duplicate externalProductId "${externalProductId}" in import batch.`,
        });
      } else {
        seenExternalIds.add(externalProductId);
      }

      const existingMapping = mappingsByExternalId.get(externalProductId);
      let mappedVariantId: string | null = null;
      let isSkipped = false;

      if (item.variantId !== undefined) {
        if (!validVariantIds.has(item.variantId)) {
          issues.push({
            severity: "ERROR",
            code: "VARIANT_NOT_FOUND",
            message: `No product variant exists with id "${item.variantId}".`,
          });
        } else {
          mappedVariantId = item.variantId;
          if (
            existingMapping &&
            existingMapping.status === "ACTIVE" &&
            existingMapping.variantId !== item.variantId
          ) {
            issues.push({
              severity: "WARNING",
              code: "MAPPING_VARIANT_REASSIGNED",
              message: `Existing mapping for "${externalProductId}" points to variant "${existingMapping.variantId}" and will be reassigned to "${item.variantId}".`,
            });
          }
        }
      } else if (existingMapping) {
        if (existingMapping.status === "ACTIVE") {
          mappedVariantId = existingMapping.variantId;
          issues.push({
            severity: "INFO",
            code: "MAPPING_RESOLVED",
            message: `Resolved externalProductId "${externalProductId}" to existing mapped variant "${existingMapping.variantId}".`,
          });
        } else if (existingMapping.status === "IGNORED") {
          isSkipped = true;
          issues.push({
            severity: "INFO",
            code: "MAPPING_IGNORED",
            message: `External product "${externalProductId}" is marked IGNORED and will be skipped.`,
          });
        } else {
          issues.push({
            severity: "ERROR",
            code: "UNMAPPED_EXTERNAL_PRODUCT",
            message: `External product "${externalProductId}" mapping is ARCHIVED and no variantId was supplied.`,
          });
        }
      } else {
        issues.push({
          severity: "ERROR",
          code: "UNMAPPED_EXTERNAL_PRODUCT",
          message: `No active mapping exists for externalProductId "${externalProductId}" and no variantId was supplied.`,
        });
      }

      if (!isSkipped && mappedVariantId) {
        if (seenMappedVariants.has(mappedVariantId)) {
          issues.push({
            severity: "ERROR",
            code: "DUPLICATE_MAPPED_VARIANT_IN_BATCH",
            message: `Multiple items in this batch map to variant "${mappedVariantId}".`,
          });
        } else {
          seenMappedVariants.add(mappedVariantId);
        }
      }

      const trackingMode =
        (mappedVariantId ? poolModeByVariant.get(mappedVariantId) : undefined) ?? "CENTRAL";
      let openingQuantity: Decimal | null = null;
      let targetWarehouseId: string | null = null;

      if (options.importOpeningStock && !isSkipped && mappedVariantId) {
        if (item.openingStockOverride !== undefined) {
          const override = parseOpeningOverride(item.openingStockOverride);
          if (override.error) {
            issues.push(override.error);
          } else if (override.quantity && override.quantity.gt(0)) {
            openingQuantity = override.quantity;
          }
        } else if (normalized?.openingStockQuantity) {
          const parsed = new Decimal(normalized.openingStockQuantity);
          if (parsed.gt(0)) {
            openingQuantity = parsed;
          }
        }

        if (openingQuantity && openingQuantity.gt(0)) {
          if (trackingMode === "CENTRAL") {
            if (item.warehouseId !== undefined) {
              issues.push({
                severity: "ERROR",
                code: "TRACKING_MODE_MISMATCH",
                message: `Variant "${mappedVariantId}" uses CENTRAL tracking; omit warehouseId.`,
              });
              openingQuantity = null;
            } else {
              targetWarehouseId = null;
            }
          } else {
            const candidateWh = item.warehouseId ?? input.defaultWarehouseId ?? null;
            if (!candidateWh) {
              issues.push({
                severity: "ERROR",
                code: "WAREHOUSE_REQUIRED",
                message: `Variant "${mappedVariantId}" uses WAREHOUSE tracking; provide warehouseId or defaultWarehouseId.`,
              });
              openingQuantity = null;
            } else {
              const whStatus = warehouseStatusMap.get(candidateWh);
              if (!whStatus) {
                issues.push({
                  severity: "ERROR",
                  code: "WAREHOUSE_NOT_FOUND",
                  message: `No warehouse exists with id "${candidateWh}".`,
                });
                openingQuantity = null;
              } else if (whStatus === "ARCHIVED") {
                issues.push({
                  severity: "ERROR",
                  code: "WAREHOUSE_ARCHIVED",
                  message: `Warehouse "${candidateWh}" is archived and cannot receive opening stock.`,
                });
                openingQuantity = null;
              } else if (!grantedWarehouseIds.has(candidateWh)) {
                issues.push({
                  severity: "ERROR",
                  code: "WAREHOUSE_ACCESS_DENIED",
                  message: `Store "${client.storeId}" does not have active access to warehouse "${candidateWh}".`,
                });
                openingQuantity = null;
              } else {
                targetWarehouseId = candidateWh;
              }
            }
          }

          if (openingQuantity && openingQuantity.gt(0)) {
            const openingKey = `${mappedVariantId}:${targetWarehouseId ?? "CENTRAL"}`;
            if (existingOpeningKeys.has(openingKey) && options.skipExistingOpeningStock) {
              openingQuantity = null;
              issues.push({
                severity: "WARNING",
                code: "OPENING_STOCK_ALREADY_POSTED",
                message: `Opening stock was already posted for variant "${mappedVariantId}"; skipping duplicate OPENING movement.`,
              });
            }
          }
        }
      }

      const failingIssue = issues.find(
        (issue) =>
          issue.severity === "ERROR" ||
          (options.failOnWarnings && issue.severity === "WARNING"),
      );

      let status: ImportItemStatus;
      let error: string | null = null;
      if (isSkipped) {
        status = "SKIPPED";
      } else if (failingIssue) {
        status = "FAILED";
        error = failingIssue.message;
      } else {
        status = "MAPPED";
      }

      plannedItems.push({
        index,
        externalProductId,
        rawPayload: item.rawPayload,
        mappedVariantId,
        status,
        error,
        issues,
        normalized,
        openingQuantity,
        targetWarehouseId,
        trackingMode,
        explicitVariantId: item.variantId,
      });
    }

    const mappedItemsCount = plannedItems.filter((i) => i.status === "MAPPED").length;
    const skippedItemsCount = plannedItems.filter((i) => i.status === "SKIPPED").length;
    const failedItemsCount = plannedItems.filter((i) => i.status === "FAILED").length;
    const warningCount = plannedItems.reduce(
      (sum, item) => sum + item.issues.filter((i) => i.severity === "WARNING").length,
      0,
    );
    const errorCount = plannedItems.reduce(
      (sum, item) => sum + item.issues.filter((i) => i.severity === "ERROR").length,
      0,
    );

    const batchStatus: ImportBatchStatus = failedItemsCount > 0 ? "FAILED" : "COMPLETED";
    const now = new Date();

    const [batch] = await tx
      .insert(importBatches)
      .values({
        clientId,
        dryRun: input.dryRun,
        status: batchStatus,
        sourceFilename: input.sourceFilename ?? null,
        startedAt: now,
        finishedAt: now,
        createdBy: actor.userId,
        notes: input.notes ?? null,
      })
      .returning();

    const insertedItems = await tx
      .insert(importBatchItems)
      .values(
        plannedItems.map((item) => ({
          batchId: batch!.id,
          externalProductId: item.externalProductId,
          rawPayload: item.rawPayload,
          mappedVariantId: item.mappedVariantId,
          status: item.status,
          error: item.error,
        })),
      )
      .returning();

    const validationInserts: Array<typeof importValidationResults.$inferInsert> = [];
    for (let i = 0; i < plannedItems.length; i += 1) {
      const planned = plannedItems[i]!;
      const itemRow = insertedItems[i]!;
      for (const issue of planned.issues) {
        validationInserts.push({
          batchId: batch!.id,
          itemId: itemRow.id,
          severity: issue.severity,
          code: issue.code,
          message: issue.message,
        });
      }
    }

    const insertedValidations =
      validationInserts.length > 0
        ? await tx.insert(importValidationResults).values(validationInserts).returning()
        : [];

    let mappingsUpserted = 0;
    let storeProductsSynced = 0;
    let openingMovementsPosted = 0;

    if (!input.dryRun && failedItemsCount === 0) {
      const mappableItems = plannedItems.filter(
        (item) => item.status === "MAPPED" && item.mappedVariantId !== null,
      );

      // 1. Upsert ERP product mappings.
      if (options.upsertMappings) {
        for (const item of mappableItems) {
          const variantId = item.mappedVariantId!;
          const existing = mappingsByExternalId.get(item.externalProductId);
          const shouldWrite =
            !existing ||
            item.explicitVariantId !== undefined ||
            existing.status !== "ACTIVE";

          if (shouldWrite) {
            await tx
              .insert(erpProductMappings)
              .values({
                clientId,
                externalProductId: item.externalProductId,
                variantId,
                externalSku: item.normalized?.externalSku ?? existing?.externalSku ?? null,
                barcode: item.normalized?.barcode ?? existing?.barcode ?? null,
                mappingSource: "import",
                status: "ACTIVE",
                createdAt: now,
                updatedAt: now,
              })
              .onConflictDoUpdate({
                target: [erpProductMappings.clientId, erpProductMappings.externalProductId],
                set: {
                  variantId,
                  externalSku: item.normalized?.externalSku ?? existing?.externalSku ?? null,
                  barcode: item.normalized?.barcode ?? existing?.barcode ?? null,
                  mappingSource: "import",
                  status: "ACTIVE",
                  updatedAt: now,
                },
              });
            mappingsUpserted += 1;
          }
        }
      }

      // 2. Sync store_products price and activation.
      if (options.syncStoreProducts) {
        for (const item of mappableItems) {
          const variantId = item.mappedVariantId!;
          const normalized = item.normalized;
          if (!normalized || normalized.sellPriceMinorUnits === null) continue;
          const priceMinorUnits = BigInt(normalized.sellPriceMinorUnits);

          await tx
            .insert(storeProducts)
            .values({
              storeId: client.storeId,
              variantId,
              enabled: true,
              priceMinorUnits,
              title: normalized.name,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [storeProducts.storeId, storeProducts.variantId],
              set: {
                enabled: true,
                priceMinorUnits,
                title: normalized.name,
                updatedAt: now,
              },
            });
          storeProductsSynced += 1;
        }
      }

      // 3. Post OPENING stock movements in ascending variantId lock order.
      const stockItems = mappableItems
        .filter((item) => item.openingQuantity !== null && item.openingQuantity.gt(0))
        .sort((a, b) => a.mappedVariantId!.localeCompare(b.mappedVariantId!));

      for (const item of stockItems) {
        const variantId = item.mappedVariantId!;
        const delta = item.openingQuantity!;
        const pool = await lockPool(tx, variantId);

        let movement;
        if (pool.trackingMode === "CENTRAL") {
          const before = q(pool.onHandQuantity);
          const after = before.plus(delta);
          assertWithinRange(after);

          await tx
            .update(stockPools)
            .set({ onHandQuantity: formatQuantity(after), updatedAt: new Date() })
            .where(eq(stockPools.variantId, variantId));

          movement = await insertMovement(tx, {
            variantId,
            warehouseId: null,
            movementType: "OPENING",
            before,
            delta,
            sourceType: "import_batch",
            sourceId: batch!.id,
            reasonCode: "ERP_MIGRATION_OPENING",
            note: `Imported opening stock for ${item.externalProductId}`,
            actorId: actor.userId,
          });
        } else {
          const warehouseId = item.targetWarehouseId;
          if (!warehouseId) {
            throw new AppError(
              422,
              ProblemCode.TRACKING_MODE_MISMATCH,
              "Warehouse required",
              `Variant "${variantId}" uses WAREHOUSE tracking; warehouseId is required.`,
            );
          }
          await shareWarehouse(tx, warehouseId, { allowArchived: false });
          await assertStoreWarehouseAccess(tx, client.storeId, warehouseId);
          const before = await lockWarehouseStock(tx, warehouseId, variantId);
          const after = before.plus(delta);
          assertWithinRange(after);

          await setWarehouseStock(tx, warehouseId, variantId, after);
          await tx
            .update(stockPools)
            .set({ updatedAt: new Date() })
            .where(eq(stockPools.variantId, variantId));

          movement = await insertMovement(tx, {
            variantId,
            warehouseId,
            movementType: "OPENING",
            before,
            delta,
            sourceType: "import_batch",
            sourceId: batch!.id,
            reasonCode: "ERP_MIGRATION_OPENING",
            note: `Imported opening stock for ${item.externalProductId}`,
            actorId: actor.userId,
          });
        }

        openingMovementsPosted += 1;
        const stockOutbox = await emitOutboxEvent(tx, {
          eventType: "inventory.stock_adjusted",
          storeId: null,
          payload: {
            id: movement.id,
            variantId: movement.variantId,
            warehouseId: movement.warehouseId,
            movementType: movement.movementType,
            quantityDelta: formatQuantity(q(movement.quantityDelta)),
            quantityBefore: formatQuantity(q(movement.quantityBefore)),
            quantityAfter: formatQuantity(q(movement.quantityAfter)),
            sourceType: movement.sourceType,
            sourceId: movement.sourceId,
            reasonCode: movement.reasonCode,
            note: movement.note,
            actorId: movement.actorId,
            createdAt: movement.createdAt.toISOString(),
          },
          occurredAt: movement.createdAt,
        });
        deliveryIds.push(...stockOutbox.deliveryIds);
      }

      const batchOutbox = await emitOutboxEvent(tx, {
        eventType: "import.batch_completed",
        storeId: client.storeId,
        payload: {
          batchId: batch!.id,
          clientId,
          storeId: client.storeId,
          erpKey: adapter.descriptor.erpKey,
          summary: {
            totalItems: plannedItems.length,
            mappedItems: mappedItemsCount,
            skippedItems: skippedItemsCount,
            failedItems: failedItemsCount,
            warningCount,
            errorCount,
            mappingsUpserted,
            storeProductsSynced,
            openingMovementsPosted,
          },
        },
        occurredAt: now,
      });
      deliveryIds.push(...batchOutbox.deliveryIds);
    }

    const summary: ImportBatchDtoShape["summary"] = {
      totalItems: plannedItems.length,
      mappedItems: mappedItemsCount,
      skippedItems: skippedItemsCount,
      failedItems: failedItemsCount,
      warningCount,
      errorCount,
      mappingsUpserted,
      storeProductsSynced,
      openingMovementsPosted,
    };

    const auditAction = input.dryRun
      ? failedItemsCount > 0
        ? "import_batch.dry_run_failed"
        : "import_batch.dry_run_completed"
      : failedItemsCount > 0
        ? "import_batch.failed"
        : "import_batch.executed";

    await recordAudit(tx, actor, {
      action: auditAction,
      entityType: "import_batch",
      entityId: batch!.id,
      after: {
        clientId,
        dryRun: input.dryRun,
        status: batchStatus,
        summary,
      },
    });

    const batchDto = toBatchDto(batch!, summary);
    return {
      ...batchDto,
      items: insertedItems.map(toBatchItemDto),
      validationResults: insertedValidations.map(toValidationResultDto),
    };
  });

  if (deliveryIds.length > 0) {
    await attemptDeliveriesBestEffort(deliveryIds);
  }

  return result;
}

export async function listImportBatches(
  clientId: string,
  query: ImportBatchListQueryInput,
): Promise<{ data: ImportBatchDtoShape[]; nextCursor: string | null }> {
  const db = getDb();
  const [client] = await db
    .select({ id: integrationClients.id })
    .from(integrationClients)
    .where(eq(integrationClients.id, clientId))
    .limit(1);
  if (!client) throw clientNotFound(clientId);

  const conditions: SQL[] = [eq(importBatches.clientId, clientId)];
  if (query.dryRun !== undefined) {
    conditions.push(eq(importBatches.dryRun, query.dryRun));
  }
  if (query.status !== undefined) {
    conditions.push(eq(importBatches.status, query.status));
  }
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${importBatches.createdAt}, ${importBatches.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await db
    .select()
    .from(importBatches)
    .where(and(...conditions))
    .orderBy(desc(importBatches.createdAt), desc(importBatches.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const summaries = await loadBatchSummaries(db, page);
  const last = page.at(-1);

  return {
    data: page.map((row) =>
      toBatchDto(
        row,
        summaries.get(row.id) ?? {
          totalItems: 0,
          mappedItems: 0,
          skippedItems: 0,
          failedItems: 0,
          warningCount: 0,
          errorCount: 0,
          mappingsUpserted: 0,
          storeProductsSynced: 0,
          openingMovementsPosted: 0,
        },
      ),
    ),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

export async function getImportBatch(
  clientId: string,
  batchId: string,
): Promise<ImportBatchDetailDtoShape> {
  const db = getDb();
  const [batch] = await db
    .select()
    .from(importBatches)
    .where(and(eq(importBatches.id, batchId), eq(importBatches.clientId, clientId)))
    .limit(1);
  if (!batch) throw batchNotFound(batchId);

  const [items, validations, summaries] = await Promise.all([
    db
      .select()
      .from(importBatchItems)
      .where(eq(importBatchItems.batchId, batchId))
      .orderBy(asc(importBatchItems.createdAt), asc(importBatchItems.id)),
    db
      .select()
      .from(importValidationResults)
      .where(eq(importValidationResults.batchId, batchId))
      .orderBy(asc(importValidationResults.createdAt), asc(importValidationResults.id)),
    loadBatchSummaries(db, [batch]),
  ]);

  const batchDto = toBatchDto(
    batch,
    summaries.get(batch.id) ?? {
      totalItems: items.length,
      mappedItems: 0,
      skippedItems: 0,
      failedItems: 0,
      warningCount: 0,
      errorCount: 0,
      mappingsUpserted: 0,
      storeProductsSynced: 0,
      openingMovementsPosted: 0,
    },
  );

  return {
    ...batchDto,
    items: items.map(toBatchItemDto),
    validationResults: validations.map(toValidationResultDto),
  };
}

export async function executeImportBatch(
  actor: Actor,
  clientId: string,
  batchId: string,
  input: ImportBatchExecuteInput,
): Promise<ImportBatchDetailDtoShape> {
  const db = getDb();
  const [source] = await db
    .select()
    .from(importBatches)
    .where(and(eq(importBatches.id, batchId), eq(importBatches.clientId, clientId)))
    .limit(1);
  if (!source) throw batchNotFound(batchId);

  if (!source.dryRun || source.status !== "COMPLETED") {
    throw new AppError(
      409,
      ProblemCode.IMPORT_BATCH_NOT_EXECUTABLE,
      "Import batch not executable",
      "Only COMPLETED dry-run import batches can be executed.",
    );
  }

  const sourceItems = await db
    .select()
    .from(importBatchItems)
    .where(eq(importBatchItems.batchId, batchId))
    .orderBy(asc(importBatchItems.createdAt), asc(importBatchItems.id));

  const overrideMap = new Map<string, ImportItemOverrideInputShape>();
  const sourceExternalIds = new Set(sourceItems.map((item) => item.externalProductId));
  for (const override of input.itemOverrides ?? []) {
    if (overrideMap.has(override.externalProductId)) {
      throw new AppError(
        422,
        ProblemCode.VALIDATION_FAILED,
        "Duplicate item override",
        `Duplicate override for externalProductId "${override.externalProductId}".`,
      );
    }
    if (!sourceExternalIds.has(override.externalProductId)) {
      throw new AppError(
        422,
        ProblemCode.VALIDATION_FAILED,
        "Unknown item override",
        `No item exists in batch "${batchId}" with externalProductId "${override.externalProductId}".`,
      );
    }
    overrideMap.set(override.externalProductId, override);
  }

  const items: ImportItemInputShape[] = sourceItems.map((item) => {
    const override = overrideMap.get(item.externalProductId);
    const variantId = override?.variantId ?? item.mappedVariantId ?? undefined;
    return {
      rawPayload: item.rawPayload,
      ...(variantId !== undefined ? { variantId } : {}),
      ...(override?.warehouseId !== undefined ? { warehouseId: override.warehouseId } : {}),
      ...(override?.openingStockOverride !== undefined
        ? { openingStockOverride: override.openingStockOverride }
        : {}),
    };
  });

  return createImportBatch(actor, clientId, {
    dryRun: false,
    sourceFilename: source.sourceFilename,
    notes: input.notes ?? `Executed from dry-run batch ${batchId}`,
    defaultWarehouseId: input.defaultWarehouseId,
    options: input.options,
    items,
  });
}

export async function cancelImportBatch(
  actor: Actor,
  clientId: string,
  batchId: string,
): Promise<ImportBatchDtoShape> {
  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(importBatches)
      .where(and(eq(importBatches.id, batchId), eq(importBatches.clientId, clientId)))
      .for("update");
    if (!existing) throw batchNotFound(batchId);

    if (
      existing.status === "CANCELLED" ||
      (!existing.dryRun && existing.status === "COMPLETED")
    ) {
      throw new AppError(
        409,
        ProblemCode.IMPORT_BATCH_NOT_CANCELLABLE,
        "Import batch not cancellable",
        existing.status === "CANCELLED"
          ? "The import batch is already cancelled."
          : "Completed live import batches cannot be cancelled.",
      );
    }

    const [updated] = await tx
      .update(importBatches)
      .set({
        status: "CANCELLED",
        finishedAt: existing.finishedAt ?? new Date(),
      })
      .where(eq(importBatches.id, batchId))
      .returning();

    const summaries = await loadBatchSummaries(tx, [updated!]);
    const dto = toBatchDto(updated!, summaries.get(updated!.id)!);

    await recordAudit(tx, actor, {
      action: "import_batch.cancelled",
      entityType: "import_batch",
      entityId: batchId,
      before: { status: existing.status },
      after: { status: updated!.status },
    });

    return dto;
  });
}

interface ReconBatchRow {
  id: string;
  client_id: string;
  dry_run: boolean;
  status: ImportBatchStatus;
  store_id: string;
  erp_key: string;
  currency_code: string | null;
}

interface ReconItemRow {
  id: string;
  batch_id: string;
  external_product_id: string;
  raw_payload: Record<string, unknown>;
  mapped_variant_id: string | null;
  status: ImportItemStatus;
}

interface ReconValidationRow {
  id: string;
  batch_id: string;
  item_id: string | null;
  severity: ImportValidationSeverity;
  code: string;
  message: string;
  created_at: Date;
}

export async function getImportBatchReconciliation(
  clientId: string,
  batchId: string,
): Promise<ImportReconciliationReportDtoShape> {
  return getSql().begin("isolation level repeatable read read only", async (sqlTx) => {
    const [batch] = await sqlTx<ReconBatchRow[]>`
      select
        b.id,
        b.client_id,
        b.dry_run,
        b.status,
        c.store_id,
        c.erp_key,
        s.currency_code
      from import_batches b
      join integration_clients c on c.id = b.client_id
      left join store_settings s on s.store_id = c.store_id
      where b.id = ${batchId}::uuid and b.client_id = ${clientId}::uuid
      limit 1
    `;
    if (!batch) throw batchNotFound(batchId);

    const currency = batch.currency_code ?? "BDT";
    const adapter = requireErpAdapter(batch.erp_key);

    const [itemRows, validationRows] = await Promise.all([
      sqlTx<ReconItemRow[]>`
        select id, batch_id, external_product_id, raw_payload, mapped_variant_id, status
        from import_batch_items
        where batch_id = ${batchId}::uuid
        order by created_at asc, id asc
      `,
      sqlTx<ReconValidationRow[]>`
        select id, batch_id, item_id, severity, code, message, created_at
        from import_validation_results
        where batch_id = ${batchId}::uuid
        order by created_at asc, id asc
      `,
    ]);

    const validationsByItem = new Map<string, ImportValidationResultDtoShape[]>();
    for (const v of validationRows) {
      if (!v.item_id) continue;
      const list = validationsByItem.get(v.item_id) ?? [];
      list.push({
        id: v.id,
        batchId: v.batch_id,
        itemId: v.item_id,
        severity: v.severity,
        code: v.code,
        message: v.message,
        createdAt: new Date(v.created_at).toISOString(),
      });
      validationsByItem.set(v.item_id, list);
    }

    const externalIds = [...new Set(itemRows.map((row) => row.external_product_id))];
    const mappedVariantIds = [
      ...new Set(
        itemRows
          .map((row) => row.mapped_variant_id)
          .filter((id): id is string => id !== null),
      ),
    ];

    const mappingByExternalId = new Map<
      string,
      { variantId: string; status: string }
    >();
    if (externalIds.length > 0) {
      const mappingRows = await sqlTx<
        Array<{ external_product_id: string; variant_id: string; status: string }>
      >`
        select external_product_id, variant_id, status
        from erp_product_mappings
        where client_id = ${clientId}::uuid
          and external_product_id = any(${externalIds}::text[])
      `;
      for (const m of mappingRows) {
        mappingByExternalId.set(m.external_product_id, {
          variantId: m.variant_id,
          status: m.status,
        });
      }
    }

    const storeProductMap = new Map<
      string,
      { enabled: boolean; priceMinorUnits: string | null }
    >();
    const poolMap = new Map<
      string,
      { trackingMode: "CENTRAL" | "WAREHOUSE"; onHand: string | null }
    >();
    const warehouseTotalMap = new Map<string, string>();
    const batchPostedMap = new Map<string, string>();

    if (mappedVariantIds.length > 0) {
      const [spRows, poolRows, whRows, postedRows] = await Promise.all([
        sqlTx<
          Array<{
            variant_id: string;
            enabled: boolean;
            price_minor_units: string | null;
          }>
        >`
          select variant_id, enabled, price_minor_units::text
          from store_products
          where store_id = ${batch.store_id}::uuid
            and variant_id = any(${mappedVariantIds}::uuid[])
        `,
        sqlTx<
          Array<{
            variant_id: string;
            tracking_mode: "CENTRAL" | "WAREHOUSE";
            on_hand_quantity: string | null;
          }>
        >`
          select variant_id, tracking_mode, on_hand_quantity::text
          from stock_pools
          where variant_id = any(${mappedVariantIds}::uuid[])
        `,
        sqlTx<Array<{ variant_id: string; total: string }>>`
          select variant_id, coalesce(sum(on_hand_quantity), 0)::text as total
          from warehouse_stock
          where variant_id = any(${mappedVariantIds}::uuid[])
          group by variant_id
        `,
        sqlTx<Array<{ variant_id: string; total: string }>>`
          select variant_id, coalesce(sum(quantity_delta), 0)::text as total
          from stock_movements
          where source_type = 'import_batch'
            and source_id = ${batchId}
            and movement_type = 'OPENING'
            and variant_id = any(${mappedVariantIds}::uuid[])
          group by variant_id
        `,
      ]);

      for (const sp of spRows) {
        storeProductMap.set(sp.variant_id, {
          enabled: sp.enabled,
          priceMinorUnits: sp.price_minor_units,
        });
      }
      for (const p of poolRows) {
        poolMap.set(p.variant_id, {
          trackingMode: p.tracking_mode,
          onHand: p.on_hand_quantity,
        });
      }
      for (const w of whRows) {
        warehouseTotalMap.set(w.variant_id, w.total);
      }
      for (const m of postedRows) {
        batchPostedMap.set(m.variant_id, m.total);
      }
    }

    const ledgerDrift = await checkVariantLedgerDrift(sqlTx, mappedVariantIds);

    let mappedItems = 0;
    let skippedItems = 0;
    let failedItems = 0;
    let activeMappingsMatched = 0;
    let priceMatchedCount = 0;
    let priceMismatchCount = 0;
    let stockMatchedCount = 0;
    let stockMismatchCount = 0;
    let negativeLegacyStockCount = 0;
    let totalLegacyOpeningStock = new Decimal(0);
    let totalBatchOpeningPosted = new Decimal(0);
    const countedVariantsOnHand = new Map<string, Decimal>();

    const reconItems: ImportReconciliationItemDtoShape[] = itemRows.map((row) => {
      if (row.status === "MAPPED") mappedItems += 1;
      else if (row.status === "SKIPPED") skippedItems += 1;
      else if (row.status === "FAILED") failedItems += 1;

      const norm = adapter.normalizeProduct(row.raw_payload, { currency }).normalized;
      const itemIssues = validationsByItem.get(row.id) ?? [];

      if (itemIssues.some((issue) => issue.code === "NEGATIVE_OPENING_STOCK")) {
        negativeLegacyStockCount += 1;
      }

      const activeMapping = mappingByExternalId.get(row.external_product_id);
      let mappingStatus: ImportReconciliationMappingStatus;
      if (row.status === "SKIPPED") {
        mappingStatus = "SKIPPED";
      } else if (row.status === "FAILED") {
        mappingStatus = "FAILED";
      } else if (activeMapping && activeMapping.status === "ACTIVE") {
        if (row.mapped_variant_id && activeMapping.variantId === row.mapped_variant_id) {
          mappingStatus = "MATCHED";
          activeMappingsMatched += 1;
        } else {
          mappingStatus = "MISMATCHED_VARIANT";
        }
      } else {
        mappingStatus = "UNMAPPED";
      }

      const sp = row.mapped_variant_id
        ? storeProductMap.get(row.mapped_variant_id)
        : undefined;
      const invexaPrice =
        sp?.priceMinorUnits !== null && sp?.priceMinorUnits !== undefined
          ? minorUnitsToDecimalString(BigInt(sp.priceMinorUnits), currency)
          : null;
      const legacyPrice = norm?.sellPriceDecimal ?? null;

      let priceMatch: boolean | null = null;
      if (legacyPrice !== null && invexaPrice !== null) {
        priceMatch = new Decimal(legacyPrice).equals(new Decimal(invexaPrice));
        if (priceMatch) priceMatchedCount += 1;
        else priceMismatchCount += 1;
      } else if (row.status === "MAPPED" && legacyPrice !== null) {
        priceMatch = false;
        priceMismatchCount += 1;
      }

      const expectedOpeningStock = norm?.openingStockQuantity ?? null;
      if (expectedOpeningStock !== null && row.status !== "SKIPPED") {
        totalLegacyOpeningStock = totalLegacyOpeningStock.plus(
          new Decimal(expectedOpeningStock),
        );
      }

      const batchPostedDec = row.mapped_variant_id
        ? q(batchPostedMap.get(row.mapped_variant_id))
        : new Decimal(0);
      totalBatchOpeningPosted = totalBatchOpeningPosted.plus(batchPostedDec);

      let trackingMode: "CENTRAL" | "WAREHOUSE" | null = null;
      let invexaOnHand: string | null = null;
      if (row.mapped_variant_id && row.status === "MAPPED") {
        const pool = poolMap.get(row.mapped_variant_id);
        trackingMode = pool?.trackingMode ?? "CENTRAL";
        const onHandDec =
          trackingMode === "CENTRAL"
            ? q(pool?.onHand)
            : q(warehouseTotalMap.get(row.mapped_variant_id));
        invexaOnHand = formatQuantity(onHandDec);
        countedVariantsOnHand.set(row.mapped_variant_id, onHandDec);
      }

      let stockDelta: string | null = null;
      let stockMatch: boolean | null = null;
      if (expectedOpeningStock !== null && invexaOnHand !== null) {
        const deltaDec = new Decimal(invexaOnHand).minus(
          new Decimal(expectedOpeningStock),
        );
        stockDelta = formatQuantity(deltaDec);
        stockMatch = deltaDec.isZero();
        if (stockMatch) stockMatchedCount += 1;
        else stockMismatchCount += 1;
      }

      return {
        itemId: row.id,
        externalProductId: row.external_product_id,
        productName: norm?.name ?? null,
        itemStatus: row.status,
        mappedVariantId: row.mapped_variant_id,
        mappingStatus,
        legacyPrice,
        invexaPrice,
        priceMatch,
        storeProductEnabled: sp?.enabled ?? null,
        legacyRawInStock: norm?.rawInStock ?? null,
        expectedOpeningStock,
        batchOpeningPosted: formatQuantity(batchPostedDec),
        invexaOnHand,
        stockDelta,
        stockMatch,
        trackingMode,
        issues: itemIssues,
      };
    });

    let totalInvexaOnHand = new Decimal(0);
    for (const val of countedVariantsOnHand.values()) {
      totalInvexaOnHand = totalInvexaOnHand.plus(val);
    }

    return {
      batchId: batch.id,
      clientId: batch.client_id,
      storeId: batch.store_id,
      erpKey: adapter.descriptor.erpKey,
      dryRun: batch.dry_run,
      status: batch.status,
      currency,
      asOf: new Date().toISOString(),
      summary: {
        totalItems: itemRows.length,
        mappedItems,
        skippedItems,
        failedItems,
        activeMappingsMatched,
        priceMatchedCount,
        priceMismatchCount,
        stockMatchedCount,
        stockMismatchCount,
        negativeLegacyStockCount,
        totalLegacyOpeningStock: formatQuantity(totalLegacyOpeningStock),
        totalBatchOpeningPosted: formatQuantity(totalBatchOpeningPosted),
        totalInvexaOnHand: formatQuantity(totalInvexaOnHand),
        ledgerDriftCount: ledgerDrift.length,
      },
      items: reconItems,
      ledgerDrift,
    };
  });
}
