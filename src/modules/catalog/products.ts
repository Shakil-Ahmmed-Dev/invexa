import { and, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { productVariants, products, units } from "@/db/schema";
import { mapWriteError } from "@/server/db-errors";
import { getDb } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  ProductDetail,
  ProductDto,
  ProductListQuery,
  VariantDto,
  VariantListQuery,
  VariantSearchItemDto,
  VariantSearchQuery,
  type ProductInput,
  type ProductPatch,
  type VariantInput,
  type VariantPatch,
} from "./schemas";

type ProductRow = typeof products.$inferSelect;
type VariantRow = typeof productVariants.$inferSelect;
type ProductDtoShape = z.infer<typeof ProductDto>;
type VariantDtoShape = z.infer<typeof VariantDto>;
type ProductDetailShape = z.infer<typeof ProductDetail>;
type VariantSearchItemShape = z.infer<typeof VariantSearchItemDto>;

function toProductDto(row: ProductRow): ProductDtoShape {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    imageUrl: row.imageUrl,
    categoryId: row.categoryId,
    brandId: row.brandId,
    measurementDimension: row.measurementDimension,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

function toVariantDto(row: VariantRow): VariantDtoShape {
  return {
    id: row.id,
    productId: row.productId,
    sku: row.sku,
    barcode: row.barcode,
    baseUnitCode: row.baseUnitCode,
    measurementDimension: row.measurementDimension,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

async function getProductRow(id: string): Promise<ProductRow> {
  const [row] = await getDb()
    .select()
    .from(products)
    .where(eq(products.id, id))
    .limit(1);
  if (!row) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Product not found",
      `No product exists with id "${id}".`,
    );
  }
  return row;
}

async function getVariantRow(id: string): Promise<VariantRow> {
  const [row] = await getDb()
    .select()
    .from(productVariants)
    .where(eq(productVariants.id, id))
    .limit(1);
  if (!row) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Variant not found",
      `No variant exists with id "${id}".`,
    );
  }
  return row;
}

/**
 * A unit must exist and measure the same dimension as the product/variant.
 * Returns the unit code so callers can persist the canonical form.
 */
async function assertUnitMatchesDimension(
  unitCode: string,
  dimension: VariantRow["measurementDimension"],
): Promise<void> {
  const [unit] = await getDb()
    .select({ dimension: units.dimension })
    .from(units)
    .where(eq(units.code, unitCode))
    .limit(1);

  if (!unit) {
    throw new AppError(
      422,
      ProblemCode.VALIDATION_FAILED,
      "Invalid unit",
      `No unit exists with code "${unitCode}".`,
    );
  }
  if (unit.dimension !== dimension) {
    throw new AppError(
      422,
      ProblemCode.UNIT_DIMENSION_MISMATCH,
      "Unit dimension mismatch",
      `Unit "${unitCode}" measures ${unit.dimension}, but the variant measures ${dimension}.`,
    );
  }
}

export async function listProducts(
  query: z.infer<typeof ProductListQuery>,
): Promise<{ data: ProductDtoShape[]; nextCursor: string | null }> {
  const conditions: SQL[] = [];
  if (query.categoryId) conditions.push(eq(products.categoryId, query.categoryId));
  if (query.brandId) conditions.push(eq(products.brandId, query.brandId));
  if (query.status) conditions.push(eq(products.status, query.status));
  if (query.q) conditions.push(ilike(products.name, `%${query.q}%`));
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${products.createdAt}, ${products.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await getDb()
    .select()
    .from(products)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(products.createdAt), desc(products.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map(toProductDto),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

export async function getProduct(id: string): Promise<ProductDetailShape> {
  const product = await getProductRow(id);
  const variants = await getDb()
    .select()
    .from(productVariants)
    .where(eq(productVariants.productId, id))
    .orderBy(asc(productVariants.createdAt), asc(productVariants.id));

  return {
    ...toProductDto(product),
    variants: variants.map(toVariantDto),
  };
}

export async function createProduct(input: ProductInput): Promise<ProductDtoShape> {
  try {
    const [row] = await getDb()
      .insert(products)
      .values({
        name: input.name,
        slug: input.slug,
        description: input.description ?? null,
        imageUrl: input.imageUrl ?? null,
        categoryId: input.categoryId ?? null,
        brandId: input.brandId ?? null,
        measurementDimension: input.measurementDimension,
        status: input.status ?? "DRAFT",
      })
      .returning();
    return toProductDto(row!);
  } catch (error) {
    mapWriteError(error, {
      conflictDetail: `A product with slug "${input.slug}" already exists.`,
    });
  }
}

export async function updateProduct(
  id: string,
  input: ProductPatch,
): Promise<ProductDtoShape> {
  const existing = await getProductRow(id);

  const patch: Partial<typeof products.$inferInsert> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.slug !== undefined) patch.slug = input.slug;
  if (input.description !== undefined) patch.description = input.description;
  if (input.imageUrl !== undefined) patch.imageUrl = input.imageUrl;
  if (input.categoryId !== undefined) patch.categoryId = input.categoryId;
  if (input.brandId !== undefined) patch.brandId = input.brandId;
  if (input.status !== undefined) {
    patch.status = input.status;
    patch.archivedAt = input.status === "ARCHIVED" ? new Date() : null;
  }

  if (Object.keys(patch).length === 0) return toProductDto(existing);
  patch.updatedAt = new Date();

  try {
    const [row] = await getDb()
      .update(products)
      .set(patch)
      .where(eq(products.id, id))
      .returning();
    return toProductDto(row!);
  } catch (error) {
    mapWriteError(error, {
      conflictDetail: `A product with slug "${input.slug}" already exists.`,
    });
  }
}

export async function listVariants(
  productId: string,
  query: z.infer<typeof VariantListQuery>,
): Promise<{ data: VariantDtoShape[]; nextCursor: string | null }> {
  await getProductRow(productId);

  const conditions: SQL[] = [eq(productVariants.productId, productId)];
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${productVariants.createdAt}, ${productVariants.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await getDb()
    .select()
    .from(productVariants)
    .where(and(...conditions))
    .orderBy(desc(productVariants.createdAt), desc(productVariants.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map(toVariantDto),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

export async function searchVariants(
  query: z.infer<typeof VariantSearchQuery>,
): Promise<{ data: VariantSearchItemShape[]; nextCursor: string | null }> {
  const conditions: SQL[] = [];
  if (query.productId) conditions.push(eq(productVariants.productId, query.productId));
  if (query.status) conditions.push(eq(productVariants.status, query.status));
  if (query.q) {
    const pattern = `%${query.q}%`;
    const match = or(
      ilike(productVariants.sku, pattern),
      ilike(productVariants.barcode, pattern),
      ilike(products.name, pattern),
    );
    if (match) conditions.push(match);
  }
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${productVariants.createdAt}, ${productVariants.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await getDb()
    .select({
      variant: productVariants,
      productName: products.name,
      productSlug: products.slug,
      productStatus: products.status,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(productVariants.createdAt), desc(productVariants.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map((row) => ({
      ...toVariantDto(row.variant),
      productName: row.productName,
      productSlug: row.productSlug,
      productStatus: row.productStatus,
    })),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.variant.createdAt, last.variant.id)
        : null,
  };
}

export async function createVariant(
  productId: string,
  input: VariantInput,
): Promise<VariantDtoShape> {
  const product = await getProductRow(productId);
  if (product.status === "ARCHIVED") {
    throw new AppError(
      409,
      ProblemCode.CONFLICT,
      "Product archived",
      "Variants cannot be added to an archived product.",
    );
  }
  if (
    input.measurementDimension &&
    input.measurementDimension !== product.measurementDimension
  ) {
    throw new AppError(
      422,
      ProblemCode.UNIT_DIMENSION_MISMATCH,
      "Dimension mismatch",
      `Variants of this product must measure ${product.measurementDimension}.`,
    );
  }
  await assertUnitMatchesDimension(input.baseUnitCode, product.measurementDimension);

  try {
    const [row] = await getDb()
      .insert(productVariants)
      .values({
        productId,
        sku: input.sku,
        barcode: input.barcode ?? null,
        baseUnitCode: input.baseUnitCode,
        measurementDimension: product.measurementDimension,
        status: "DRAFT",
      })
      .returning();
    return toVariantDto(row!);
  } catch (error) {
    mapWriteError(error, {
      conflictDetail: `A variant with SKU "${input.sku}" or barcode "${input.barcode ?? ""}" already exists.`,
    });
  }
}

export async function getVariant(id: string): Promise<VariantDtoShape> {
  return toVariantDto(await getVariantRow(id));
}

export async function updateVariant(
  id: string,
  input: VariantPatch,
): Promise<VariantDtoShape> {
  const existing = await getVariantRow(id);

  const patch: Partial<typeof productVariants.$inferInsert> = {};
  if (input.sku !== undefined) patch.sku = input.sku;
  if (input.barcode !== undefined) patch.barcode = input.barcode;
  if (input.status !== undefined) {
    patch.status = input.status;
    patch.archivedAt = input.status === "ARCHIVED" ? new Date() : null;
  }

  if (Object.keys(patch).length === 0) return toVariantDto(existing);
  patch.updatedAt = new Date();

  try {
    const [row] = await getDb()
      .update(productVariants)
      .set(patch)
      .where(eq(productVariants.id, id))
      .returning();
    return toVariantDto(row!);
  } catch (error) {
    mapWriteError(error, {
      conflictDetail: `A variant with SKU "${input.sku}" or barcode "${input.barcode ?? ""}" already exists.`,
    });
  }
}
