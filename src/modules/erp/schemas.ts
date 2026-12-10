import { z } from "zod";
import { paginationQuery } from "@/server/pagination";

/**
 * Zod contracts for Phase 9 ERP adapters and product mappings.
 * Single source of truth for request/response validation and OpenAPI.
 */

export const MAPPING_STATUSES = ["ACTIVE", "IGNORED", "ARCHIVED"] as const;
export type MappingStatus = (typeof MAPPING_STATUSES)[number];
export const MappingStatusSchema = z.enum(MAPPING_STATUSES);

export const ERP_ORDER_ACTIONS = ["RESERVE", "FULFILL", "CANCEL"] as const;
export type ErpOrderAction = (typeof ERP_ORDER_ACTIONS)[number];
export const ErpOrderActionSchema = z.enum(ERP_ORDER_ACTIONS);

export const ERP_VALIDATION_SEVERITIES = ["INFO", "WARNING", "ERROR"] as const;
export type ErpValidationSeverity = (typeof ERP_VALIDATION_SEVERITIES)[number];

/* -------------------------------------------------------------------------- */
/* Adapter Descriptor & Preview DTOs                                          */
/* -------------------------------------------------------------------------- */

export const ErpFieldMappingRuleDto = z
  .object({
    sourceField: z.string(),
    targetField: z.string(),
    transform: z.string(),
    required: z.boolean(),
    notes: z.string().optional(),
  })
  .meta({ id: "ErpFieldMappingRule" });

export const ErpAdapterDescriptorDto = z
  .object({
    erpKey: z.string(),
    displayName: z.string(),
    aliases: z.array(z.string()),
    sourceSystem: z.string(),
    defaultCurrency: z.string(),
    orderStatuses: z.array(z.string()),
    orderStatusMap: z.record(z.string(), ErpOrderActionSchema),
    shippingMethods: z.array(z.string()),
    entrySources: z.array(z.string()),
    fieldMappings: z.object({
      product: z.array(ErpFieldMappingRuleDto),
      order: z.array(ErpFieldMappingRuleDto),
      vendorEntry: z.array(ErpFieldMappingRuleDto),
    }),
  })
  .meta({ id: "ErpAdapterDescriptor" });

export const ErpAdapterListDto = z
  .object({
    data: z.array(ErpAdapterDescriptorDto),
  })
  .meta({ id: "ErpAdapterList" });

export const ErpPreviewKindSchema = z.enum(["product", "order"]);

export const ErpPreviewRequest = z
  .object({
    kind: ErpPreviewKindSchema,
    payload: z.record(z.string(), z.unknown()),
    currency: z.string().trim().length(3).optional(),
  })
  .strict()
  .meta({ id: "ErpPreviewRequest" });

export const ErpValidationIssueDto = z
  .object({
    severity: z.enum(ERP_VALIDATION_SEVERITIES),
    code: z.string(),
    field: z.string().optional(),
    message: z.string(),
  })
  .meta({ id: "ErpValidationIssue" });

export const NormalizedErpProductDto = z
  .object({
    externalProductId: z.string(),
    name: z.string(),
    sellPriceDecimal: z.string(),
    sellPriceMinorUnits: z.string().nullable(),
    currency: z.string(),
    purchasePriceDecimal: z.string(),
    openingStockQuantity: z.string().nullable(),
    rawInStock: z.string().nullable(),
    externalSku: z.string().nullable(),
    barcode: z.string().nullable(),
  })
  .meta({ id: "NormalizedErpProduct" });

export const NormalizedErpOrderItemDto = z
  .object({
    externalProductId: z.string(),
    quantity: z.string(),
    sellPriceDecimal: z.string().nullable(),
    purchasePriceDecimal: z.string().nullable(),
    discountDecimal: z.string().nullable(),
  })
  .meta({ id: "NormalizedErpOrderItem" });

export const NormalizedErpOrderDto = z
  .object({
    externalOrderId: z.string(),
    invoiceNumber: z.string().nullable(),
    cnNumber: z.string().nullable(),
    rawStatus: z.string(),
    action: ErpOrderActionSchema,
    shippingMethod: z.string().nullable(),
    entrySource: z.string().nullable(),
    orderDate: z.string().nullable(),
    items: z.array(NormalizedErpOrderItemDto),
  })
  .meta({ id: "NormalizedErpOrder" });

export const ErpPreviewResponseDto = z
  .object({
    erpKey: z.string(),
    kind: ErpPreviewKindSchema,
    valid: z.boolean(),
    normalized: z.union([NormalizedErpProductDto, NormalizedErpOrderDto]).nullable(),
    issues: z.array(ErpValidationIssueDto),
  })
  .meta({ id: "ErpPreviewResponse" });

/* -------------------------------------------------------------------------- */
/* Product Mapping DTOs & Inputs                                              */
/* -------------------------------------------------------------------------- */

const externalProductIdField = z.string().trim().min(1).max(128);
const externalSkuField = z.string().trim().min(1).max(128).nullable();
const barcodeField = z.string().trim().min(1).max(128).nullable();
const mappingSourceField = z.string().trim().min(1).max(64);

export const ErpProductMappingDto = z
  .object({
    id: z.uuid(),
    clientId: z.uuid(),
    externalProductId: z.string(),
    variantId: z.uuid(),
    externalSku: z.string().nullable(),
    barcode: z.string().nullable(),
    mappingSource: z.string(),
    status: MappingStatusSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "ErpProductMapping" });

export const ErpProductMappingPage = z
  .object({
    data: z.array(ErpProductMappingDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "ErpProductMappingPage" });

export const ErpProductMappingListQuery = z
  .object({
    ...paginationQuery,
    status: MappingStatusSchema.optional(),
    variantId: z.uuid().optional(),
    externalProductId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export const ErpProductMappingCreate = z
  .object({
    externalProductId: externalProductIdField,
    variantId: z.uuid(),
    externalSku: externalSkuField.optional(),
    barcode: barcodeField.optional(),
    mappingSource: mappingSourceField.default("MANUAL"),
    status: MappingStatusSchema.default("ACTIVE"),
  })
  .strict()
  .meta({ id: "ErpProductMappingCreate" });

export const ErpProductMappingUpdate = z
  .object({
    variantId: z.uuid().optional(),
    externalSku: externalSkuField.optional(),
    barcode: barcodeField.optional(),
    mappingSource: mappingSourceField.optional(),
    status: MappingStatusSchema.optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.variantId !== undefined ||
      data.externalSku !== undefined ||
      data.barcode !== undefined ||
      data.mappingSource !== undefined ||
      data.status !== undefined,
    { message: "At least one field must be provided." },
  )
  .meta({ id: "ErpProductMappingUpdate" });

export const ErpProductMappingBulkUpsert = z
  .object({
    items: z.array(ErpProductMappingCreate).min(1).max(100),
  })
  .strict()
  .refine(
    (data) => {
      const seen = new Set<string>();
      for (const item of data.items) {
        if (seen.has(item.externalProductId)) return false;
        seen.add(item.externalProductId);
      }
      return true;
    },
    { message: "Duplicate externalProductId values are not allowed in a single batch." },
  )
  .meta({ id: "ErpProductMappingBulkUpsert" });

export const ErpProductMappingBulkUpsertResult = z
  .object({
    created: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    data: z.array(ErpProductMappingDto),
  })
  .meta({ id: "ErpProductMappingBulkUpsertResult" });

export const ErpProductMappingResolveRequest = z
  .object({
    externalProductIds: z.array(externalProductIdField).min(1).max(100),
  })
  .strict()
  .meta({ id: "ErpProductMappingResolveRequest" });

export const ErpProductMappingResolveResponse = z
  .object({
    data: z.array(ErpProductMappingDto),
    unmappedExternalProductIds: z.array(z.string()),
  })
  .meta({ id: "ErpProductMappingResolveResponse" });

export type ErpFieldMappingRuleShape = z.infer<typeof ErpFieldMappingRuleDto>;
export type ErpAdapterDescriptorShape = z.infer<typeof ErpAdapterDescriptorDto>;
export type ErpPreviewRequestInput = z.infer<typeof ErpPreviewRequest>;
export type ErpValidationIssueShape = z.infer<typeof ErpValidationIssueDto>;
export type NormalizedErpProductShape = z.infer<typeof NormalizedErpProductDto>;
export type NormalizedErpOrderItemShape = z.infer<typeof NormalizedErpOrderItemDto>;
export type NormalizedErpOrderShape = z.infer<typeof NormalizedErpOrderDto>;
export type ErpPreviewResponseShape = z.infer<typeof ErpPreviewResponseDto>;
export type ErpProductMappingDtoShape = z.infer<typeof ErpProductMappingDto>;
export type ErpProductMappingCreateInput = z.infer<typeof ErpProductMappingCreate>;
export type ErpProductMappingUpdateInput = z.infer<typeof ErpProductMappingUpdate>;
export type ErpProductMappingBulkUpsertInput = z.infer<typeof ErpProductMappingBulkUpsert>;
export type ErpProductMappingBulkUpsertResultShape = z.infer<
  typeof ErpProductMappingBulkUpsertResult
>;
export type ErpProductMappingResolveRequestInput = z.infer<
  typeof ErpProductMappingResolveRequest
>;
export type ErpProductMappingResolveResponseShape = z.infer<
  typeof ErpProductMappingResolveResponse
>;
