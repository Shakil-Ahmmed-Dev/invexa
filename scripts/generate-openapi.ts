import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { createDocument } from "zod-openapi";
import {
  BrandCreate,
  BrandDto,
  BrandListQuery,
  BrandPage,
  BrandUpdate,
  CategoryCreate,
  CategoryDto,
  CategoryListQuery,
  CategoryPage,
  CategoryUpdate,
  ProductCreate,
  ProductDetail,
  ProductDto,
  ProductListQuery,
  ProductPage,
  ProductUpdate,
  StoreProductDto,
  StoreProductListQuery,
  StoreProductPage,
  StoreProductUpdate,
  UnitConversionDto,
  UnitConversionList,
  UnitConversionUpsert,
  UnitCreate,
  UnitDto,
  UnitList,
  UnitListQuery,
  VariantCreate,
  VariantDto,
  VariantListQuery,
  VariantPage,
  VariantSearchPage,
  VariantSearchQuery,
  VariantUpdate,
} from "@/modules/catalog/schemas";
import {
  UserCreate,
  UserDto,
  UserListQuery,
  UserPage,
  UserUpdate,
} from "@/modules/users/schemas";
import {
  StoreCreate,
  StoreDetail,
  StoreListQuery,
  StoreMemberDto,
  StoreMemberList,
  StoreMemberUpsert,
  StorePage,
  StoreSettingsDto,
  StoreSettingsUpdate,
  StoreUpdate,
  StoreWarehouseDto,
  StoreWarehouseGrant,
  StoreWarehouseList,
  StoreWarehouseListQuery,
  WarehouseCreate,
  WarehouseDto,
  WarehouseListQuery,
  WarehousePage,
  WarehouseUpdate,
} from "@/modules/stores/schemas";
import {
  ReconciliationQuery,
  ReconciliationReport,
  StockAdjustmentCreate,
  StockBalanceListQuery,
  StockBalancePage,
  StockMovementDto,
  StockMovementListQuery,
  StockMovementPage,
  TrackingModeUpdate,
  VariantStockDto,
  WarehouseTransferCreate,
  WarehouseTransferDto,
  WarehouseTransferListQuery,
  WarehouseTransferPage,
} from "@/modules/inventory/schemas";
import {
  AvailabilityQuery,
  AvailabilityResponse,
  FulfillmentResult,
  ReservationCancel,
  ReservationCreate,
  ReservationDto,
  ReservationFulfill,
  ReservationListQuery,
  ReservationPage,
} from "@/modules/reservations/schemas";
import {
  IntegrationClientCreate,
  IntegrationClientDetailDto,
  IntegrationClientListQuery,
  IntegrationClientPage,
  IntegrationClientUpdate,
  IntegrationCredentialCreate,
  IntegrationCredentialCreatedDto,
  IntegrationCredentialList,
  IntegrationCredentialListQuery,
  IntegrationCredentialRotate,
  IntegrationCredentialRotatedDto,
  IntegrationMeDto,
} from "@/modules/integrations/schemas";
import {
  AdminOutboxEventFeedQuery,
  OutboxDeliveryDto,
  OutboxDeliveryListQuery,
  OutboxDeliveryPage,
  OutboxEventFeedPage,
  OutboxEventFeedQuery,
  OutboxEventReplayInput,
  OutboxEventReplayResult,
  WebhookEndpointCreate,
  WebhookEndpointCreatedDto,
  WebhookEndpointDto,
  WebhookEndpointList,
  WebhookEndpointUpdate,
  WebhookSecretRotatedDto,
} from "@/modules/outbox/schemas";
import {
  IntegrationReturnCreate,
  ReturnCreate,
  ReturnDto,
  ReturnListQuery,
  ReturnPage,
} from "@/modules/returns/schemas";
import {
  AuditLogListQuery,
  AuditLogPage,
  OpsMetricsDto,
} from "@/modules/ops/schemas";
import {
  ErpAdapterDescriptorDto,
  ErpAdapterListDto,
  ErpPreviewRequest,
  ErpPreviewResponseDto,
  ErpProductMappingBulkUpsert,
  ErpProductMappingBulkUpsertResult,
  ErpProductMappingCreate,
  ErpProductMappingDto,
  ErpProductMappingListQuery,
  ErpProductMappingPage,
  ErpProductMappingResolveRequest,
  ErpProductMappingResolveResponse,
  ErpProductMappingUpdate,
} from "@/modules/erp/schemas";
import {
  ImportBatchCreate,
  ImportBatchDetailDto,
  ImportBatchDto,
  ImportBatchExecute,
  ImportBatchListQuery,
  ImportBatchPage,
  ImportReconciliationReportDto,
} from "@/modules/imports/schemas";

/**
 * Generates `openapi.json` from the Zod schemas that also validate requests and
 * responses. Run with `pnpm openapi:generate` and commit the output.
 */

const Problem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    code: z.string(),
    detail: z.string().optional(),
    instance: z.string().optional(),
    requestId: z.string().optional(),
    errors: z.unknown().optional(),
  })
  .meta({ id: "Problem" });

const Health = z
  .object({
    status: z.literal("ok"),
    database: z.literal("ok"),
    timestamp: z.string(),
    durationMs: z.number().int(),
  })
  .meta({ id: "Health" });

const Me = z
  .object({
    user: z.object({
      id: z.string(),
      name: z.string(),
      email: z.string(),
      role: z.string(),
      mustChangePassword: z.boolean(),
    }),
    stores: z.array(
      z.object({
        storeId: z.string(),
        storeName: z.string(),
        storeSlug: z.string(),
        role: z.string(),
      }),
    ),
  })
  .meta({ id: "Me" });

const TickRequest = z
  .object({
    categories: z
      .array(z.enum(["expiries", "outbox", "reconciliation", "cleanup"]))
      .optional(),
  })
  .meta({ id: "TickRequest" });

const TickResponse = z
  .object({
    processed: z.number().int(),
    failed: z.number().int(),
    deadLettered: z.number().int(),
    remaining: z.number().int(),
    durationMs: z.number().int(),
  })
  .meta({ id: "TickResponse" });

const problemContent = {
  "application/problem+json": { schema: Problem },
};
const json = (schema: z.ZodType) => ({
  "application/json": { schema },
});

const errorResponse = (description: string) => ({
  description,
  content: problemContent,
});

const commonErrors = {
  400: errorResponse("Malformed request, body or cursor"),
  401: errorResponse("Not authenticated"),
  403: errorResponse("Insufficient role or scope"),
  404: errorResponse("Not found or not visible"),
  409: errorResponse("Conflict with existing data"),
  422: errorResponse("Request violates a domain rule"),
  429: errorResponse("Rate limit exceeded"),
};

const idempotencyHeaders = z.object({
  "Idempotency-Key": z
    .string()
    .min(1)
    .max(255)
    .meta({ description: "Client-generated idempotency key (24h retention)" }),
});

const integrationSecurity: Array<Record<string, string[]>> = [
  { integrationApiKey: [] },
  { integrationBearer: [] },
];

const idPath = (name: string) =>
  z.object({ [name]: z.uuid().meta({ description: `${name} (UUID)` }) });

const document = createDocument({
  openapi: "3.1.0",
  info: {
    title: "Invexa API",
    version: "1.0.0",
    description:
      "Centralized inventory platform API. All endpoints require a session; catalog writes and platform administration (stores, settings, warehouses, access) require OWNER/ADMIN.",
  },
  security: [{ sessionCookie: [] }],
  components: {
    securitySchemes: {
      sessionCookie: {
        type: "apiKey",
        in: "cookie",
        name: "better-auth.session_token",
        description: "Better Auth database session cookie.",
      },
      internalBearer: {
        type: "http",
        scheme: "bearer",
        description: "CRON_SECRET bearer token for the internal tick.",
      },
      integrationApiKey: {
        type: "apiKey",
        in: "header",
        name: "X-Api-Key",
        description: "Scoped per-store integration API key.",
      },
      integrationBearer: {
        type: "http",
        scheme: "bearer",
        description: "Scoped per-store integration API key passed as a Bearer token.",
      },
    },
  },
  paths: {
    "/api/v1/health": {
      get: {
        summary: "Health check",
        security: [],
        responses: {
          "200": {
            description: "Service and database healthy",
            content: json(Health),
          },
          "503": errorResponse("Database unavailable"),
        },
      },
    },
    "/api/v1/me": {
      get: {
        summary: "Current session and store access",
        responses: {
          "200": { description: "Current user", content: json(Me) },
          "401": errorResponse("Not authenticated"),
        },
      },
    },
    "/api/v1/me/password": {
      post: {
        summary: "Change current user password and clear mustChangePassword flag",
        requestBody: {
          required: true,
          content: json(
            z
              .object({
                currentPassword: z.string().min(1),
                newPassword: z.string().min(8).max(128),
                revokeOtherSessions: z.boolean().optional(),
              })
              .meta({ id: "PasswordChangeInput" }),
          ),
        },
        responses: {
          "200": {
            description: "Password updated",
            content: json(
              z.object({ ok: z.literal(true), mustChangePassword: z.literal(false) }),
            ),
          },
          ...commonErrors,
        },
      },
    },
    "/api/v1/users": {
      get: {
        summary: "List platform users (OWNER/ADMIN)",
        requestParams: { query: UserListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(UserPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create a staff user (OWNER/ADMIN)",
        requestBody: { required: true, content: json(UserCreate) },
        responses: {
          "201": { description: "Created", content: json(UserDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/users/{userId}": {
      get: {
        summary: "Get a user by id (OWNER/ADMIN)",
        requestParams: { path: z.object({ userId: z.string().min(1) }) },
        responses: {
          "200": { description: "User", content: json(UserDto) },
          ...commonErrors,
        },
      },
      patch: {
        summary: "Update a user's name, role, or password reset requirement (OWNER/ADMIN)",
        requestParams: { path: z.object({ userId: z.string().min(1) }) },
        requestBody: { required: true, content: json(UserUpdate) },
        responses: {
          "200": { description: "Updated", content: json(UserDto) },
          ...commonErrors,
        },
      },
    },
    "/api/internal/tick": {
      get: {
        summary: "Vercel Cron entrypoint to run bounded background work",
        tags: ["Internal"],
        security: [{ internalBearer: [] }],
        responses: {
          "200": { description: "Tick summary", content: json(TickResponse) },
          "401": errorResponse("Invalid bearer token"),
        },
      },
      post: {
        summary: "Run bounded background work",
        tags: ["Internal"],
        security: [{ internalBearer: [] }],
        requestBody: {
          required: false,
          content: json(TickRequest),
        },
        responses: {
          "200": { description: "Tick summary", content: json(TickResponse) },
          "400": errorResponse("Invalid categories"),
          "401": errorResponse("Invalid bearer token"),
        },
      },
    },

    "/api/v1/categories": {
      get: {
        summary: "List categories",
        requestParams: { query: CategoryListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(CategoryPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create a category",
        requestBody: { required: true, content: json(CategoryCreate) },
        responses: {
          "201": { description: "Created", content: json(CategoryDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/categories/{categoryId}": {
      get: {
        summary: "Get a category",
        requestParams: { path: idPath("categoryId") },
        responses: {
          "200": { description: "Category", content: json(CategoryDto) },
          ...commonErrors,
        },
      },
      patch: {
        summary: "Update a category (rename, reparent, archive)",
        requestParams: { path: idPath("categoryId") },
        requestBody: { required: true, content: json(CategoryUpdate) },
        responses: {
          "200": { description: "Updated", content: json(CategoryDto) },
          ...commonErrors,
        },
      },
    },

    "/api/v1/brands": {
      get: {
        summary: "List brands",
        requestParams: { query: BrandListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(BrandPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create a brand",
        requestBody: { required: true, content: json(BrandCreate) },
        responses: {
          "201": { description: "Created", content: json(BrandDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/brands/{brandId}": {
      get: {
        summary: "Get a brand",
        requestParams: { path: idPath("brandId") },
        responses: {
          "200": { description: "Brand", content: json(BrandDto) },
          ...commonErrors,
        },
      },
      patch: {
        summary: "Update a brand",
        requestParams: { path: idPath("brandId") },
        requestBody: { required: true, content: json(BrandUpdate) },
        responses: {
          "200": { description: "Updated", content: json(BrandDto) },
          ...commonErrors,
        },
      },
    },

    "/api/v1/units": {
      get: {
        summary: "List measurement units",
        requestParams: { query: UnitListQuery },
        responses: {
          "200": { description: "Units", content: json(UnitList) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create a measurement unit",
        requestBody: { required: true, content: json(UnitCreate) },
        responses: {
          "201": { description: "Created", content: json(UnitDto) },
          ...commonErrors,
        },
      },
    },

    "/api/v1/products": {
      get: {
        summary: "List products",
        requestParams: { query: ProductListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(ProductPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create a product",
        requestBody: { required: true, content: json(ProductCreate) },
        responses: {
          "201": { description: "Created", content: json(ProductDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/products/{productId}": {
      get: {
        summary: "Get a product with its variants",
        requestParams: { path: idPath("productId") },
        responses: {
          "200": { description: "Product", content: json(ProductDetail) },
          ...commonErrors,
        },
      },
      patch: {
        summary: "Update a product (fields, status, archive)",
        requestParams: { path: idPath("productId") },
        requestBody: { required: true, content: json(ProductUpdate) },
        responses: {
          "200": { description: "Updated", content: json(ProductDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/products/{productId}/variants": {
      get: {
        summary: "List variants of a product",
        requestParams: { path: idPath("productId"), query: VariantListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(VariantPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create a variant",
        requestParams: { path: idPath("productId") },
        requestBody: { required: true, content: json(VariantCreate) },
        responses: {
          "201": { description: "Created", content: json(VariantDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/variants/{variantId}": {
      get: {
        summary: "Get a variant",
        requestParams: { path: idPath("variantId") },
        responses: {
          "200": { description: "Variant", content: json(VariantDto) },
          ...commonErrors,
        },
      },
      patch: {
        summary: "Update a variant (sku, barcode, status)",
        requestParams: { path: idPath("variantId") },
        requestBody: { required: true, content: json(VariantUpdate) },
        responses: {
          "200": { description: "Updated", content: json(VariantDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/variants": {
      get: {
        summary: "Search product variants across the global catalog",
        requestParams: { query: VariantSearchQuery },
        responses: {
          "200": { description: "Cursor page", content: json(VariantSearchPage) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/variants/{variantId}/unit-conversions": {
      get: {
        summary: "List unit conversions for a variant",
        requestParams: { path: idPath("variantId") },
        responses: {
          "200": {
            description: "Conversions",
            content: json(UnitConversionList),
          },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create or replace a variant unit conversion",
        requestParams: { path: idPath("variantId") },
        requestBody: { required: true, content: json(UnitConversionUpsert) },
        responses: {
          "201": { description: "Created or replaced", content: json(UnitConversionDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/variants/{variantId}/unit-conversions/{unitCode}": {
      delete: {
        summary: "Delete a variant unit conversion",
        requestParams: {
          path: z.object({
            variantId: z.uuid(),
            unitCode: z.string().min(1).meta({ description: "Unit code" }),
          }),
        },
        responses: {
          "204": { description: "Deleted" },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores": {
      get: {
        summary: "List stores visible to the caller",
        requestParams: { query: StoreListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(StorePage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create a store with its settings",
        requestBody: { required: true, content: json(StoreCreate) },
        responses: {
          "201": { description: "Created", content: json(StoreDetail) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}": {
      get: {
        summary: "Get a store with its settings",
        requestParams: { path: idPath("storeId") },
        responses: {
          "200": { description: "Store", content: json(StoreDetail) },
          ...commonErrors,
        },
      },
      patch: {
        summary: "Update, archive or unarchive a store",
        requestParams: { path: idPath("storeId") },
        requestBody: { required: true, content: json(StoreUpdate) },
        responses: {
          "200": { description: "Updated", content: json(StoreDetail) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/settings": {
      get: {
        summary: "Get store settings",
        requestParams: { path: idPath("storeId") },
        responses: {
          "200": { description: "Settings", content: json(StoreSettingsDto) },
          ...commonErrors,
        },
      },
      patch: {
        summary: "Update (or create) store settings",
        requestParams: { path: idPath("storeId") },
        requestBody: { required: true, content: json(StoreSettingsUpdate) },
        responses: {
          "200": { description: "Updated", content: json(StoreSettingsDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/warehouses": {
      get: {
        summary: "List warehouses the store may use",
        requestParams: {
          path: idPath("storeId"),
          query: StoreWarehouseListQuery,
        },
        responses: {
          "200": { description: "Grants", content: json(StoreWarehouseList) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/warehouses/{warehouseId}": {
      put: {
        summary: "Grant or update store access to a warehouse",
        requestParams: {
          path: z.object({ storeId: z.uuid(), warehouseId: z.uuid() }),
        },
        requestBody: { required: true, content: json(StoreWarehouseGrant) },
        responses: {
          "200": { description: "Grant", content: json(StoreWarehouseDto) },
          ...commonErrors,
        },
      },
      delete: {
        summary: "Revoke store access to a warehouse",
        requestParams: {
          path: z.object({ storeId: z.uuid(), warehouseId: z.uuid() }),
        },
        responses: {
          "204": { description: "Revoked" },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/members": {
      get: {
        summary: "List store-scoped members",
        requestParams: { path: idPath("storeId") },
        responses: {
          "200": { description: "Members", content: json(StoreMemberList) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/members/{userId}": {
      put: {
        summary: "Grant or change a user's store role",
        requestParams: {
          path: z.object({ storeId: z.uuid(), userId: z.string().min(1) }),
        },
        requestBody: { required: true, content: json(StoreMemberUpsert) },
        responses: {
          "200": { description: "Member", content: json(StoreMemberDto) },
          ...commonErrors,
        },
      },
      delete: {
        summary: "Remove a user's store access",
        requestParams: {
          path: z.object({ storeId: z.uuid(), userId: z.string().min(1) }),
        },
        responses: {
          "204": { description: "Removed" },
          ...commonErrors,
        },
      },
    },
    "/api/v1/warehouses": {
      get: {
        summary: "List all warehouses",
        requestParams: { query: WarehouseListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(WarehousePage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create a warehouse",
        requestBody: { required: true, content: json(WarehouseCreate) },
        responses: {
          "201": { description: "Created", content: json(WarehouseDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/warehouses/{warehouseId}": {
      get: {
        summary: "Get a warehouse",
        requestParams: { path: idPath("warehouseId") },
        responses: {
          "200": { description: "Warehouse", content: json(WarehouseDto) },
          ...commonErrors,
        },
      },
      patch: {
        summary: "Update, archive or unarchive a warehouse",
        requestParams: { path: idPath("warehouseId") },
        requestBody: { required: true, content: json(WarehouseUpdate) },
        responses: {
          "200": { description: "Updated", content: json(WarehouseDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/products": {
      get: {
        summary: "List configured store products with effective values",
        requestParams: {
          path: idPath("storeId"),
          query: StoreProductListQuery,
        },
        responses: {
          "200": { description: "Cursor page", content: json(StoreProductPage) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/products/{variantId}": {
      get: {
        summary: "Resolve the effective product for a store",
        requestParams: {
          path: z.object({ storeId: z.uuid(), variantId: z.uuid() }),
        },
        responses: {
          "200": { description: "Effective product", content: json(StoreProductDto) },
          ...commonErrors,
        },
      },
      put: {
        summary: "Create or update a store product override",
        requestParams: {
          path: z.object({ storeId: z.uuid(), variantId: z.uuid() }),
        },
        requestBody: { required: true, content: json(StoreProductUpdate) },
        responses: {
          "200": { description: "Effective product", content: json(StoreProductDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/inventory/balances": {
      get: {
        summary: "List paginated stock balances across variants",
        requestParams: { query: StockBalanceListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(StockBalancePage) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/inventory/variants/{variantId}": {
      get: {
        summary: "Get on-hand, reserved and per-warehouse stock for a variant",
        requestParams: { path: idPath("variantId") },
        responses: {
          "200": { description: "Stock", content: json(VariantStockDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/inventory/variants/{variantId}/tracking-mode": {
      put: {
        summary: "Switch a variant from CENTRAL to WAREHOUSE tracking",
        requestParams: { path: idPath("variantId") },
        requestBody: { required: true, content: json(TrackingModeUpdate) },
        responses: {
          "200": { description: "Stock after the change", content: json(VariantStockDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/inventory/movements": {
      get: {
        summary: "List stock movements (ledger)",
        requestParams: { query: StockMovementListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(StockMovementPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Post an opening, adjustment, write-off or correction movement",
        requestBody: { required: true, content: json(StockAdjustmentCreate) },
        responses: {
          "201": { description: "Movement", content: json(StockMovementDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/inventory/transfers": {
      get: {
        summary: "List warehouse transfers",
        requestParams: { query: WarehouseTransferListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(WarehouseTransferPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Transfer stock between warehouses (WAREHOUSE mode)",
        requestBody: { required: true, content: json(WarehouseTransferCreate) },
        responses: {
          "201": { description: "Transfer", content: json(WarehouseTransferDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/inventory/transfers/{transferId}": {
      get: {
        summary: "Get a warehouse transfer",
        requestParams: { path: idPath("transferId") },
        responses: {
          "200": { description: "Transfer", content: json(WarehouseTransferDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/inventory/reconciliation": {
      get: {
        summary: "Recompute projections from the ledgers and report drift",
        requestParams: { query: ReconciliationQuery },
        responses: {
          "200": { description: "Report", content: json(ReconciliationReport) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/availability": {
      get: {
        summary: "Get store availability for a batch of variants",
        requestParams: {
          path: idPath("storeId"),
          query: AvailabilityQuery,
        },
        responses: {
          "200": { description: "Availability", content: json(AvailabilityResponse) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/reservations": {
      get: {
        summary: "List reservations for a store",
        requestParams: {
          path: idPath("storeId"),
          query: ReservationListQuery,
        },
        responses: {
          "200": { description: "Cursor page", content: json(ReservationPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create an order-bound reservation (idempotent by externalOrderId)",
        requestParams: { path: idPath("storeId") },
        requestBody: { required: true, content: json(ReservationCreate) },
        responses: {
          "200": { description: "Idempotent replay", content: json(ReservationDto) },
          "201": { description: "Created", content: json(ReservationDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/reservations/{reservationId}": {
      get: {
        summary: "Get a reservation by id",
        requestParams: {
          path: z.object({ storeId: z.uuid(), reservationId: z.uuid() }),
        },
        responses: {
          "200": { description: "Reservation", content: json(ReservationDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/reservations/{reservationId}/fulfill": {
      post: {
        summary: "Partially or fully fulfill a reservation",
        requestParams: {
          path: z.object({ storeId: z.uuid(), reservationId: z.uuid() }),
        },
        requestBody: { required: true, content: json(ReservationFulfill) },
        responses: {
          "200": { description: "Idempotent replay", content: json(FulfillmentResult) },
          "201": { description: "Fulfilled", content: json(FulfillmentResult) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/stores/{storeId}/reservations/{reservationId}/cancel": {
      post: {
        summary: "Cancel an open reservation and release remaining stock",
        requestParams: {
          path: z.object({ storeId: z.uuid(), reservationId: z.uuid() }),
        },
        requestBody: { required: false, content: json(ReservationCancel) },
        responses: {
          "200": { description: "Cancelled", content: json(ReservationDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients": {
      get: {
        summary: "List integration clients (OWNER/ADMIN)",
        requestParams: { query: IntegrationClientListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(IntegrationClientPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create a 1:1 store integration client (OWNER/ADMIN)",
        requestBody: { required: true, content: json(IntegrationClientCreate) },
        responses: {
          "201": { description: "Created", content: json(IntegrationClientDetailDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}": {
      get: {
        summary: "Get an integration client and its credentials (OWNER/ADMIN)",
        requestParams: { path: idPath("clientId") },
        responses: {
          "200": { description: "Client detail", content: json(IntegrationClientDetailDto) },
          ...commonErrors,
        },
      },
      patch: {
        summary: "Update or archive an integration client (OWNER/ADMIN)",
        requestParams: { path: idPath("clientId") },
        requestBody: { required: true, content: json(IntegrationClientUpdate) },
        responses: {
          "200": { description: "Updated", content: json(IntegrationClientDetailDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/credentials": {
      get: {
        summary: "List credentials for an integration client (OWNER/ADMIN)",
        requestParams: {
          path: idPath("clientId"),
          query: IntegrationCredentialListQuery,
        },
        responses: {
          "200": { description: "Credentials", content: json(IntegrationCredentialList) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Issue a new scoped API key for an integration client (OWNER/ADMIN)",
        requestParams: { path: idPath("clientId") },
        requestBody: { required: true, content: json(IntegrationCredentialCreate) },
        responses: {
          "201": { description: "Issued (plaintext apiKey shown once)", content: json(IntegrationCredentialCreatedDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/credentials/{credentialId}": {
      delete: {
        summary: "Revoke an integration credential (OWNER/ADMIN)",
        requestParams: {
          path: z.object({ clientId: z.uuid(), credentialId: z.uuid() }),
        },
        responses: {
          "204": { description: "Revoked" },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/credentials/{credentialId}/rotate": {
      post: {
        summary: "Rotate an integration credential with optional grace period (OWNER/ADMIN)",
        requestParams: {
          path: z.object({ clientId: z.uuid(), credentialId: z.uuid() }),
        },
        requestBody: { required: false, content: json(IntegrationCredentialRotate) },
        responses: {
          "201": { description: "Rotated (new apiKey shown once)", content: json(IntegrationCredentialRotatedDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/me": {
      get: {
        summary: "Inspect the authenticated integration client, credential, and derived store",
        security: integrationSecurity,
        responses: {
          "200": { description: "Integration identity", content: json(IntegrationMeDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/products": {
      get: {
        summary: "List effective store products for the credential's store",
        security: integrationSecurity,
        requestParams: { query: StoreProductListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(StoreProductPage) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/products/{variantId}": {
      get: {
        summary: "Resolve an effective store product for the credential's store",
        security: integrationSecurity,
        requestParams: { path: idPath("variantId") },
        responses: {
          "200": { description: "Effective product", content: json(StoreProductDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/availability": {
      get: {
        summary: "Get variant availability for the credential's store",
        security: integrationSecurity,
        requestParams: { query: AvailabilityQuery },
        responses: {
          "200": { description: "Availability", content: json(AvailabilityResponse) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/reservations": {
      get: {
        summary: "List reservations for the credential's store",
        security: integrationSecurity,
        requestParams: { query: ReservationListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(ReservationPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create an order-bound reservation (idempotent via Idempotency-Key and externalOrderId)",
        security: integrationSecurity,
        requestParams: { header: idempotencyHeaders },
        requestBody: { required: true, content: json(ReservationCreate) },
        responses: {
          "200": { description: "Idempotent replay", content: json(ReservationDto) },
          "201": { description: "Created", content: json(ReservationDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/reservations/{reservationId}": {
      get: {
        summary: "Get a reservation by id for the credential's store",
        security: integrationSecurity,
        requestParams: { path: idPath("reservationId") },
        responses: {
          "200": { description: "Reservation", content: json(ReservationDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/reservations/{reservationId}/fulfill": {
      post: {
        summary: "Partially or fully fulfill a reservation (idempotent via Idempotency-Key and externalReference)",
        security: integrationSecurity,
        requestParams: {
          path: idPath("reservationId"),
          header: idempotencyHeaders,
        },
        requestBody: { required: true, content: json(ReservationFulfill) },
        responses: {
          "200": { description: "Idempotent replay", content: json(FulfillmentResult) },
          "201": { description: "Fulfilled", content: json(FulfillmentResult) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/reservations/{reservationId}/cancel": {
      post: {
        summary: "Cancel an open reservation (idempotent via Idempotency-Key)",
        security: integrationSecurity,
        requestParams: {
          path: idPath("reservationId"),
          header: idempotencyHeaders,
        },
        requestBody: { required: false, content: json(ReservationCancel) },
        responses: {
          "200": { description: "Cancelled", content: json(ReservationDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/returns": {
      get: {
        summary: "List stock returns visible to the caller",
        requestParams: { query: ReturnListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(ReturnPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Record a stock return (RESTOCK or WRITE_OFF)",
        requestBody: { required: true, content: json(ReturnCreate) },
        responses: {
          "201": { description: "Recorded", content: json(ReturnDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/returns/{returnId}": {
      get: {
        summary: "Get a stock return by id",
        requestParams: { path: idPath("returnId") },
        responses: {
          "200": { description: "Return detail", content: json(ReturnDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/returns": {
      post: {
        summary: "Record a stock return for the credential's store (idempotent via Idempotency-Key)",
        security: integrationSecurity,
        requestParams: { header: idempotencyHeaders },
        requestBody: { required: true, content: json(IntegrationReturnCreate) },
        responses: {
          "201": { description: "Recorded", content: json(ReturnDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/events": {
      get: {
        summary: "Pull outbox events for the credential's store ordered by publication_seq",
        security: integrationSecurity,
        requestParams: { query: OutboxEventFeedQuery },
        responses: {
          "200": { description: "Event feed page", content: json(OutboxEventFeedPage) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/webhooks": {
      get: {
        summary: "List webhook endpoints for an integration client (OWNER/ADMIN)",
        requestParams: { path: idPath("clientId") },
        responses: {
          "200": { description: "Webhook endpoints", content: json(WebhookEndpointList) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create a webhook endpoint for an integration client (OWNER/ADMIN)",
        requestParams: { path: idPath("clientId") },
        requestBody: { required: true, content: json(WebhookEndpointCreate) },
        responses: {
          "201": { description: "Created (signingSecret shown once)", content: json(WebhookEndpointCreatedDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/webhooks/{webhookId}": {
      get: {
        summary: "Get a webhook endpoint (OWNER/ADMIN)",
        requestParams: {
          path: z.object({ clientId: z.uuid(), webhookId: z.uuid() }),
        },
        responses: {
          "200": { description: "Webhook endpoint", content: json(WebhookEndpointDto) },
          ...commonErrors,
        },
      },
      patch: {
        summary: "Update or toggle a webhook endpoint (OWNER/ADMIN)",
        requestParams: {
          path: z.object({ clientId: z.uuid(), webhookId: z.uuid() }),
        },
        requestBody: { required: true, content: json(WebhookEndpointUpdate) },
        responses: {
          "200": { description: "Updated", content: json(WebhookEndpointDto) },
          ...commonErrors,
        },
      },
      delete: {
        summary: "Deactivate a webhook endpoint (OWNER/ADMIN)",
        requestParams: {
          path: z.object({ clientId: z.uuid(), webhookId: z.uuid() }),
        },
        responses: {
          "204": { description: "Deactivated" },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/webhooks/{webhookId}/rotate-secret": {
      post: {
        summary: "Rotate a webhook endpoint signing secret with 24h dual-secret grace (OWNER/ADMIN)",
        requestParams: {
          path: z.object({ clientId: z.uuid(), webhookId: z.uuid() }),
        },
        responses: {
          "200": { description: "Rotated (new signingSecret shown once)", content: json(WebhookSecretRotatedDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/outbox/events": {
      get: {
        summary: "Pull outbox events across stores (OWNER/ADMIN)",
        requestParams: { query: AdminOutboxEventFeedQuery },
        responses: {
          "200": { description: "Event feed page", content: json(OutboxEventFeedPage) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/outbox/events/{eventId}/replay": {
      post: {
        summary: "Replay an outbox event to active webhook endpoints (OWNER/ADMIN)",
        requestParams: { path: z.object({ eventId: z.string().min(1) }) },
        requestBody: { required: false, content: json(OutboxEventReplayInput) },
        responses: {
          "200": { description: "Replayed", content: json(OutboxEventReplayResult) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/outbox/deliveries": {
      get: {
        summary: "List outbox webhook deliveries (OWNER/ADMIN)",
        requestParams: { query: OutboxDeliveryListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(OutboxDeliveryPage) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/outbox/deliveries/{deliveryId}/replay": {
      post: {
        summary: "Replay a specific outbox webhook delivery (OWNER/ADMIN)",
        requestParams: { path: idPath("deliveryId") },
        responses: {
          "201": { description: "Replay delivery created", content: json(OutboxDeliveryDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/ops/metrics": {
      get: {
        summary: "Operational metrics snapshot and alert evaluation (OWNER/ADMIN)",
        tags: ["Ops"],
        responses: {
          "200": { description: "Operational metrics", content: json(OpsMetricsDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/ops/audit-logs": {
      get: {
        summary: "List append-only audit log entries (OWNER/ADMIN)",
        tags: ["Ops"],
        requestParams: { query: AuditLogListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(AuditLogPage) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/adapters": {
      get: {
        summary: "List registered ERP adapter contracts (OWNER/ADMIN)",
        tags: ["ERP Integration"],
        responses: {
          "200": { description: "Registered ERP adapters", content: json(ErpAdapterListDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/adapters/{erpKey}": {
      get: {
        summary: "Get a registered ERP adapter contract and field mappings (OWNER/ADMIN)",
        tags: ["ERP Integration"],
        requestParams: { path: z.object({ erpKey: z.string().min(1) }) },
        responses: {
          "200": { description: "ERP adapter contract", content: json(ErpAdapterDescriptorDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/adapters/{erpKey}/preview": {
      post: {
        summary: "Validate and normalize a raw ERP product or order payload (OWNER/ADMIN)",
        tags: ["ERP Integration"],
        requestParams: { path: z.object({ erpKey: z.string().min(1) }) },
        requestBody: { required: true, content: json(ErpPreviewRequest) },
        responses: {
          "200": { description: "Normalization preview", content: json(ErpPreviewResponseDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/mappings": {
      get: {
        summary: "List ERP product mappings for an integration client (OWNER/ADMIN)",
        tags: ["ERP Integration"],
        requestParams: {
          path: idPath("clientId"),
          query: ErpProductMappingListQuery,
        },
        responses: {
          "200": { description: "Cursor page", content: json(ErpProductMappingPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create an ERP product mapping for an integration client (OWNER/ADMIN)",
        tags: ["ERP Integration"],
        requestParams: { path: idPath("clientId") },
        requestBody: { required: true, content: json(ErpProductMappingCreate) },
        responses: {
          "201": { description: "Created", content: json(ErpProductMappingDto) },
          ...commonErrors,
        },
      },
      put: {
        summary: "Bulk upsert ERP product mappings for an integration client (OWNER/ADMIN)",
        tags: ["ERP Integration"],
        requestParams: { path: idPath("clientId") },
        requestBody: { required: true, content: json(ErpProductMappingBulkUpsert) },
        responses: {
          "200": {
            description: "Bulk upsert summary",
            content: json(ErpProductMappingBulkUpsertResult),
          },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/mappings/{mappingId}": {
      get: {
        summary: "Get an ERP product mapping by id (OWNER/ADMIN)",
        tags: ["ERP Integration"],
        requestParams: {
          path: z.object({ clientId: z.uuid(), mappingId: z.uuid() }),
        },
        responses: {
          "200": { description: "Product mapping", content: json(ErpProductMappingDto) },
          ...commonErrors,
        },
      },
      patch: {
        summary: "Update an ERP product mapping (OWNER/ADMIN)",
        tags: ["ERP Integration"],
        requestParams: {
          path: z.object({ clientId: z.uuid(), mappingId: z.uuid() }),
        },
        requestBody: { required: true, content: json(ErpProductMappingUpdate) },
        responses: {
          "200": { description: "Updated", content: json(ErpProductMappingDto) },
          ...commonErrors,
        },
      },
      delete: {
        summary: "Archive an ERP product mapping (OWNER/ADMIN)",
        tags: ["ERP Integration"],
        requestParams: {
          path: z.object({ clientId: z.uuid(), mappingId: z.uuid() }),
        },
        responses: {
          "204": { description: "Archived" },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/mappings": {
      get: {
        summary: "List ERP product mappings for the authenticated integration client",
        tags: ["ERP Integration"],
        security: integrationSecurity,
        requestParams: { query: ErpProductMappingListQuery },
        responses: {
          "200": { description: "Cursor page", content: json(ErpProductMappingPage) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integration/mappings/resolve": {
      post: {
        summary: "Resolve external ERP product IDs to active Invexa variant mappings",
        tags: ["ERP Integration"],
        security: integrationSecurity,
        requestBody: { required: true, content: json(ErpProductMappingResolveRequest) },
        responses: {
          "200": {
            description: "Resolved mappings and unmapped IDs",
            content: json(ErpProductMappingResolveResponse),
          },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/imports": {
      get: {
        summary: "List ERP migration import batches for an integration client (OWNER/ADMIN)",
        tags: ["Imports"],
        requestParams: {
          path: idPath("clientId"),
          query: ImportBatchListQuery,
        },
        responses: {
          "200": { description: "Cursor page", content: json(ImportBatchPage) },
          ...commonErrors,
        },
      },
      post: {
        summary: "Create and run a dry-run or live ERP migration import batch (OWNER/ADMIN)",
        tags: ["Imports"],
        requestParams: { path: idPath("clientId") },
        requestBody: { required: true, content: json(ImportBatchCreate) },
        responses: {
          "201": { description: "Import batch processed", content: json(ImportBatchDetailDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/imports/{batchId}": {
      get: {
        summary: "Get an ERP migration import batch with items and validation issues (OWNER/ADMIN)",
        tags: ["Imports"],
        requestParams: {
          path: z.object({ clientId: z.uuid(), batchId: z.uuid() }),
        },
        responses: {
          "200": { description: "Import batch detail", content: json(ImportBatchDetailDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/imports/{batchId}/execute": {
      post: {
        summary: "Execute a completed dry-run import batch as a live import (OWNER/ADMIN)",
        tags: ["Imports"],
        requestParams: {
          path: z.object({ clientId: z.uuid(), batchId: z.uuid() }),
        },
        requestBody: { required: false, content: json(ImportBatchExecute) },
        responses: {
          "201": { description: "Live import batch executed", content: json(ImportBatchDetailDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/imports/{batchId}/cancel": {
      post: {
        summary: "Cancel a dry-run or failed import batch (OWNER/ADMIN)",
        tags: ["Imports"],
        requestParams: {
          path: z.object({ clientId: z.uuid(), batchId: z.uuid() }),
        },
        responses: {
          "200": { description: "Cancelled", content: json(ImportBatchDto) },
          ...commonErrors,
        },
      },
    },
    "/api/v1/integrations/clients/{clientId}/imports/{batchId}/reconciliation": {
      get: {
        summary: "Generate a read-only migration reconciliation report for an import batch (OWNER/ADMIN)",
        tags: ["Imports"],
        requestParams: {
          path: z.object({ clientId: z.uuid(), batchId: z.uuid() }),
        },
        responses: {
          "200": {
            description: "Migration reconciliation report",
            content: json(ImportReconciliationReportDto),
          },
          ...commonErrors,
        },
      },
    },
  },
});

const outPath = join(process.cwd(), "openapi.json");
writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
console.log(`Wrote ${outPath}`);
