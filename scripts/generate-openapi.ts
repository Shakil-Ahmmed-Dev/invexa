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
  VariantUpdate,
} from "@/modules/catalog/schemas";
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
  403: errorResponse("Insufficient role"),
  404: errorResponse("Not found or not visible"),
  409: errorResponse("Conflict with existing data"),
  422: errorResponse("Request violates a domain rule"),
};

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
    "/api/internal/tick": {
      post: {
        summary: "Run bounded background work",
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
  },
});

const outPath = join(process.cwd(), "openapi.json");
writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
console.log(`Wrote ${outPath}`);
