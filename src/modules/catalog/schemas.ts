import { z } from "zod";
import { paginationQuery } from "@/server/pagination";

/**
 * Zod contracts for the catalog module. These are the single source of truth:
 * route handlers validate against them and `pnpm openapi:generate` renders
 * them into the committed OpenAPI document.
 */

export const catalogStatus = z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]);
export const measurementDimension = z.enum(["COUNT", "MASS", "VOLUME", "LENGTH"]);

const nameField = z.string().trim().min(1).max(200);
const slugField = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Use lowercase letters, digits and single hyphens.",
  );
const descriptionField = z.string().trim().max(5000);
const imageUrlField = z.string().trim().min(1).max(2048);
const unitCodeField = z
  .string()
  .trim()
  .min(1)
  .max(16)
  .regex(/^[A-Za-z0-9_.-]+$/, "Use letters, digits, dot, dash or underscore.")
  .transform((value) => value.toUpperCase());

const timestamps = {
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

/* -------------------------------------------------------------------------- */
/* Categories                                                                 */
/* -------------------------------------------------------------------------- */

export const CategoryDto = z
  .object({
    id: z.uuid(),
    parentId: z.uuid().nullable(),
    name: z.string(),
    slug: z.string(),
    status: catalogStatus,
    ...timestamps,
  })
  .meta({ id: "Category" });

export const CategoryPage = z
  .object({
    data: z.array(CategoryDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "CategoryPage" });

export const CategoryCreate = z
  .object({
    name: nameField,
    slug: slugField,
    parentId: z.uuid().nullable().optional(),
    status: z.enum(["DRAFT", "ACTIVE"]).optional(),
  })
  .strict()
  .meta({ id: "CategoryCreate" });

export const CategoryUpdate = z
  .object({
    name: nameField.optional(),
    slug: slugField.optional(),
    parentId: z.uuid().nullable().optional(),
    status: catalogStatus.optional(),
  })
  .strict()
  .meta({ id: "CategoryUpdate" });

export const CategoryListQuery = z
  .object({
    ...paginationQuery,
    parentId: z.uuid().optional(),
    status: catalogStatus.optional(),
  })
  .strict();

/* -------------------------------------------------------------------------- */
/* Brands                                                                     */
/* -------------------------------------------------------------------------- */

export const BrandDto = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    status: catalogStatus,
    ...timestamps,
  })
  .meta({ id: "Brand" });

export const BrandPage = z
  .object({
    data: z.array(BrandDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "BrandPage" });

export const BrandCreate = z
  .object({
    name: nameField,
    slug: slugField,
    status: z.enum(["DRAFT", "ACTIVE"]).optional(),
  })
  .strict()
  .meta({ id: "BrandCreate" });

export const BrandUpdate = z
  .object({
    name: nameField.optional(),
    slug: slugField.optional(),
    status: catalogStatus.optional(),
  })
  .strict()
  .meta({ id: "BrandUpdate" });

export const BrandListQuery = z
  .object({
    ...paginationQuery,
    status: catalogStatus.optional(),
  })
  .strict();

/* -------------------------------------------------------------------------- */
/* Units                                                                      */
/* -------------------------------------------------------------------------- */

export const UnitDto = z
  .object({
    code: z.string(),
    name: z.string(),
    dimension: measurementDimension,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Unit" });

export const UnitList = z.object({ data: z.array(UnitDto) }).meta({ id: "UnitList" });

export const UnitCreate = z
  .object({
    code: unitCodeField,
    name: nameField,
    dimension: measurementDimension,
  })
  .strict()
  .meta({ id: "UnitCreate" });

export const UnitListQuery = z
  .object({ dimension: measurementDimension.optional() })
  .strict();

/* -------------------------------------------------------------------------- */
/* Products / variants                                                        */
/* -------------------------------------------------------------------------- */

export const ProductDto = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    description: z.string().nullable(),
    imageUrl: z.string().nullable(),
    categoryId: z.uuid().nullable(),
    brandId: z.uuid().nullable(),
    measurementDimension,
    status: catalogStatus,
    ...timestamps,
    archivedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "Product" });

export const ProductPage = z
  .object({
    data: z.array(ProductDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "ProductPage" });

export const VariantDto = z
  .object({
    id: z.uuid(),
    productId: z.uuid(),
    sku: z.string(),
    barcode: z.string().nullable(),
    baseUnitCode: z.string(),
    measurementDimension,
    status: catalogStatus,
    ...timestamps,
    archivedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "Variant" });

export const VariantPage = z
  .object({
    data: z.array(VariantDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "VariantPage" });

export const ProductDetail = ProductDto.extend({
  variants: z.array(VariantDto),
}).meta({ id: "ProductDetail" });

export const ProductCreate = z
  .object({
    name: nameField,
    slug: slugField,
    description: descriptionField.nullable().optional(),
    imageUrl: imageUrlField.nullable().optional(),
    categoryId: z.uuid().nullable().optional(),
    brandId: z.uuid().nullable().optional(),
    measurementDimension,
    status: z.enum(["DRAFT", "ACTIVE"]).optional(),
  })
  .strict()
  .meta({ id: "ProductCreate" });

export const ProductUpdate = z
  .object({
    name: nameField.optional(),
    slug: slugField.optional(),
    description: descriptionField.nullable().optional(),
    imageUrl: imageUrlField.nullable().optional(),
    categoryId: z.uuid().nullable().optional(),
    brandId: z.uuid().nullable().optional(),
    status: catalogStatus.optional(),
  })
  .strict()
  .meta({ id: "ProductUpdate" });

export const ProductListQuery = z
  .object({
    ...paginationQuery,
    categoryId: z.uuid().optional(),
    brandId: z.uuid().optional(),
    status: catalogStatus.optional(),
    q: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export const VariantCreate = z
  .object({
    sku: z.string().trim().min(1).max(64),
    barcode: z.string().trim().min(1).max(64).nullable().optional(),
    baseUnitCode: unitCodeField,
    measurementDimension: measurementDimension.optional(),
  })
  .strict()
  .meta({ id: "VariantCreate" });

export const VariantListQuery = z
  .object({ ...paginationQuery })
  .strict();

export const VariantSearchItemDto = VariantDto.extend({
  productName: z.string(),
  productSlug: z.string(),
  productStatus: catalogStatus,
}).meta({ id: "VariantSearchItem" });

export const VariantSearchPage = z
  .object({
    data: z.array(VariantSearchItemDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "VariantSearchPage" });

export const VariantSearchQuery = z
  .object({
    ...paginationQuery,
    q: z.string().trim().min(1).max(200).optional(),
    status: catalogStatus.optional(),
    productId: z.uuid().optional(),
  })
  .strict();

export const VariantUpdate = z
  .object({
    sku: z.string().trim().min(1).max(64).optional(),
    barcode: z.string().trim().min(1).max(64).nullable().optional(),
    status: catalogStatus.optional(),
  })
  .strict()
  .meta({ id: "VariantUpdate" });

/* -------------------------------------------------------------------------- */
/* Unit conversions                                                           */
/* -------------------------------------------------------------------------- */

export const UnitConversionDto = z
  .object({
    id: z.uuid(),
    variantId: z.uuid(),
    unitCode: z.string(),
    factorToBase: z.string(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "UnitConversion" });

export const UnitConversionList = z
  .object({ data: z.array(UnitConversionDto) })
  .meta({ id: "UnitConversionList" });

export const UnitConversionUpsert = z
  .object({
    unitCode: unitCodeField,
    factorToBase: z
      .string()
      .trim()
      .regex(/^\d+(?:\.\d{1,3})?$/, "Use a positive decimal with at most 3 fractional digits."),
  })
  .strict()
  .meta({ id: "UnitConversionUpsert" });

/* -------------------------------------------------------------------------- */
/* Store products                                                             */
/* -------------------------------------------------------------------------- */

export const StoreProductDto = z
  .object({
    storeId: z.uuid(),
    variantId: z.uuid(),
    enabled: z.boolean(),
    price: z.string().nullable(),
    currency: z.string().length(3),
    title: z.string(),
    description: z.string().nullable(),
    imageUrl: z.string().nullable(),
    product: z.object({
      id: z.uuid(),
      name: z.string(),
      slug: z.string(),
      status: catalogStatus,
    }),
    variant: z.object({
      id: z.uuid(),
      sku: z.string(),
      barcode: z.string().nullable(),
      baseUnitCode: z.string(),
      measurementDimension,
      status: catalogStatus,
    }),
    updatedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "StoreProduct" });

export const StoreProductPage = z
  .object({
    data: z.array(StoreProductDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "StoreProductPage" });

export const StoreProductUpdate = z
  .object({
    enabled: z.boolean().optional(),
    price: z.string().trim().min(1).nullable().optional(),
    title: z.string().trim().min(1).max(200).nullable().optional(),
    description: descriptionField.nullable().optional(),
    imageUrl: imageUrlField.nullable().optional(),
  })
  .strict()
  .meta({ id: "StoreProductUpdate" });

export const StoreProductListQuery = z
  .object({
    ...paginationQuery,
    enabled: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
  })
  .strict();

export type CategoryInput = z.infer<typeof CategoryCreate>;
export type CategoryPatch = z.infer<typeof CategoryUpdate>;
export type BrandInput = z.infer<typeof BrandCreate>;
export type BrandPatch = z.infer<typeof BrandUpdate>;
export type UnitInput = z.infer<typeof UnitCreate>;
export type ProductInput = z.infer<typeof ProductCreate>;
export type ProductPatch = z.infer<typeof ProductUpdate>;
export type VariantInput = z.infer<typeof VariantCreate>;
export type VariantPatch = z.infer<typeof VariantUpdate>;
export type StoreProductPatch = z.infer<typeof StoreProductUpdate>;
