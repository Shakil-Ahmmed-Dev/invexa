import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  productVariants,
  products,
  storeProducts,
  storeSettings,
} from "@/db/schema";
import { mapWriteError } from "@/server/db-errors";
import { getDb, type Executor } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import {
  currencyExponent,
  decimalStringToMinorUnits,
  minorUnitsToDecimalString,
} from "@/lib/money";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  StoreProductDto,
  StoreProductListQuery,
  type StoreProductPatch,
} from "./schemas";

type StoreProductRow = typeof storeProducts.$inferSelect;
type VariantRow = typeof productVariants.$inferSelect;
type ProductRow = typeof products.$inferSelect;
type StoreProductDtoShape = z.infer<typeof StoreProductDto>;

const MAX_BIGINT = 9_223_372_036_854_775_807n;

/**
 * Read the store currency. With `lock`, the settings row is held `FOR SHARE`
 * so a concurrent currency change (which takes `FOR UPDATE`) waits until this
 * price write commits, and then sees the new price in its repricing check.
 */
async function getStoreCurrency(
  storeId: string,
  options: { executor?: Executor; lock?: boolean } = {},
): Promise<string> {
  const query = (options.executor ?? getDb())
    .select({ currencyCode: storeSettings.currencyCode })
    .from(storeSettings)
    .where(eq(storeSettings.storeId, storeId))
    .limit(1);
  const [row] = options.lock ? await query.for("share") : await query;
  if (!row) {
    throw new AppError(
      409,
      ProblemCode.STORE_SETTINGS_MISSING,
      "Store settings missing",
      "The store has no settings row, so its selling currency is unknown.",
    );
  }
  return row.currencyCode;
}

async function getVariantWithProduct(
  variantId: string,
): Promise<{ variant: VariantRow; product: ProductRow }> {
  const [row] = await getDb()
    .select({ variant: productVariants, product: products })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(eq(productVariants.id, variantId))
    .limit(1);
  if (!row) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Variant not found",
      `No variant exists with id "${variantId}".`,
    );
  }
  return row;
}

function parsePrice(value: string, currency: string): bigint {
  try {
    const minor = decimalStringToMinorUnits(value, currency);
    if (minor < 0n) {
      throw new Error("Price cannot be negative.");
    }
    if (minor > MAX_BIGINT) {
      throw new Error("Price exceeds the supported BIGINT range.");
    }
    return minor;
  } catch (error) {
    throw new AppError(
      422,
      ProblemCode.INVALID_PRICE,
      "Invalid price",
      `Price must be a non-negative decimal with at most ${currencyExponent(
        currency,
      )} fractional digits for ${currency}.${error instanceof Error ? ` ${error.message}` : ""}`,
    );
  }
}

function toStoreProductDto(
  source: {
    storeId: string;
    override: StoreProductRow | null;
    variant: VariantRow;
    product: ProductRow;
    currency: string;
  },
): StoreProductDtoShape {
  const { override, variant, product, currency } = source;
  return {
    storeId: source.storeId,
    variantId: variant.id,
    enabled: override?.enabled ?? false,
    price:
      override?.priceMinorUnits != null
        ? minorUnitsToDecimalString(override.priceMinorUnits, currency)
        : null,
    currency,
    title: override?.title ?? product.name,
    description: override?.description ?? product.description,
    imageUrl: override?.imageUrl ?? product.imageUrl,
    product: {
      id: product.id,
      name: product.name,
      slug: product.slug,
      status: product.status,
    },
    variant: {
      id: variant.id,
      sku: variant.sku,
      barcode: variant.barcode,
      baseUnitCode: variant.baseUnitCode,
      measurementDimension: variant.measurementDimension,
      status: variant.status,
    },
    updatedAt: override?.updatedAt.toISOString() ?? null,
  };
}

export async function listStoreProducts(
  storeId: string,
  query: z.infer<typeof StoreProductListQuery>,
): Promise<{ data: StoreProductDtoShape[]; nextCursor: string | null }> {
  const currency = await getStoreCurrency(storeId);

  const conditions: SQL[] = [eq(storeProducts.storeId, storeId)];
  if (query.enabled !== undefined) {
    conditions.push(eq(storeProducts.enabled, query.enabled));
  }
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${storeProducts.createdAt}, ${storeProducts.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await getDb()
    .select({
      override: storeProducts,
      variant: productVariants,
      product: products,
    })
    .from(storeProducts)
    .innerJoin(productVariants, eq(productVariants.id, storeProducts.variantId))
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(and(...conditions))
    .orderBy(desc(storeProducts.createdAt), desc(storeProducts.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const data = page.map((row) =>
    toStoreProductDto({
      storeId,
      override: row.override,
      variant: row.variant,
      product: row.product,
      currency,
    }),
  );

  return {
    data,
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.override.createdAt, last.override.id)
        : null,
  };
}

/**
 * Effective store-facing product: store overrides merged over global catalog
 * data. Price never inherits; it exists only per store.
 */
export async function getEffectiveProduct(
  storeId: string,
  variantId: string,
): Promise<StoreProductDtoShape> {
  const currency = await getStoreCurrency(storeId);
  const { variant, product } = await getVariantWithProduct(variantId);

  const [override] = await getDb()
    .select()
    .from(storeProducts)
    .where(
      and(
        eq(storeProducts.storeId, storeId),
        eq(storeProducts.variantId, variantId),
      ),
    )
    .limit(1);

  return toStoreProductDto({
    storeId,
    override: override ?? null,
    variant,
    product,
    currency,
  });
}

export async function upsertStoreProduct(
  storeId: string,
  variantId: string,
  input: StoreProductPatch,
): Promise<StoreProductDtoShape> {
  try {
    return await getDb().transaction((tx) =>
      upsertStoreProductInTx(tx, storeId, variantId, input),
    );
  } catch (error) {
    if (error instanceof AppError) throw error;
    mapWriteError(error, {
      conflictDetail: "A store product override already exists for this variant.",
    });
  }
}

async function upsertStoreProductInTx(
  tx: Executor,
  storeId: string,
  variantId: string,
  input: StoreProductPatch,
): Promise<StoreProductDtoShape> {
  const currency = await getStoreCurrency(storeId, { executor: tx, lock: true });
  const { variant, product } = await getVariantWithProduct(variantId);

  const [existing] = await tx
    .select()
    .from(storeProducts)
    .where(
      and(
        eq(storeProducts.storeId, storeId),
        eq(storeProducts.variantId, variantId),
      ),
    )
    .limit(1);

  let priceMinorUnits = existing?.priceMinorUnits ?? null;
  if (input.price !== undefined) {
    priceMinorUnits =
      input.price === null ? null : parsePrice(input.price, currency);
  }

  const enabled = input.enabled ?? existing?.enabled ?? false;
  if (enabled && priceMinorUnits === null) {
    throw new AppError(
      422,
      ProblemCode.STORE_PRODUCT_PRICE_REQUIRED,
      "Price required",
      "A store price is required before the product can be enabled.",
    );
  }

  const values = {
    storeId,
    variantId,
    enabled,
    priceMinorUnits,
    title: input.title !== undefined ? input.title : (existing?.title ?? null),
    description:
      input.description !== undefined
        ? input.description
        : (existing?.description ?? null),
    imageUrl:
      input.imageUrl !== undefined ? input.imageUrl : (existing?.imageUrl ?? null),
  };

  const now = new Date();
  const updatable = {
    enabled: values.enabled,
    priceMinorUnits: values.priceMinorUnits,
    title: values.title,
    description: values.description,
    imageUrl: values.imageUrl,
  };

  const [row] = await tx
    .insert(storeProducts)
    .values({ ...values, updatedAt: now })
    .onConflictDoUpdate({
      target: [storeProducts.storeId, storeProducts.variantId],
      set: { ...updatable, updatedAt: now },
    })
    .returning();

  return toStoreProductDto({
    storeId,
    override: row ?? null,
    variant,
    product,
    currency,
  });
}
