import { and, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  products,
  productVariants,
  stockPools,
  warehouseStock,
} from "@/db/schema";
import { formatQuantity } from "@/lib/quantity";
import { getDb } from "@/server/db";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  StockBalanceItemDto,
  StockBalanceListQuery,
} from "./schemas";
import { q } from "./stock";

type StockBalanceItemShape = z.infer<typeof StockBalanceItemDto>;

/**
 * Paginated variant stock balance overview across CENTRAL and WAREHOUSE modes.
 * Supports filtering by SKU/barcode/product name, trackingMode, or warehouseId.
 */
export async function listStockBalances(
  query: z.infer<typeof StockBalanceListQuery>,
): Promise<{ data: StockBalanceItemShape[]; nextCursor: string | null }> {
  const db = getDb();
  const conditions: SQL[] = [];

  if (query.q) {
    const pattern = `%${query.q}%`;
    const match = or(
      ilike(productVariants.sku, pattern),
      ilike(productVariants.barcode, pattern),
      ilike(products.name, pattern),
    );
    if (match) conditions.push(match);
  }

  if (query.trackingMode) {
    if (query.trackingMode === "CENTRAL") {
      const modeCond = or(
        eq(stockPools.trackingMode, "CENTRAL"),
        sql`${stockPools.variantId} IS NULL`,
      );
      if (modeCond) conditions.push(modeCond);
    } else {
      conditions.push(eq(stockPools.trackingMode, "WAREHOUSE"));
    }
  }

  if (query.warehouseId) {
    conditions.push(
      sql`EXISTS (
        SELECT 1 FROM ${warehouseStock} ws
        WHERE ws.variant_id = ${productVariants.id}
          AND ws.warehouse_id = ${query.warehouseId}::uuid
      )`,
    );
  }

  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${productVariants.createdAt}, ${productVariants.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await db
    .select({
      variantId: productVariants.id,
      productId: products.id,
      productName: products.name,
      productSlug: products.slug,
      sku: productVariants.sku,
      barcode: productVariants.barcode,
      baseUnitCode: productVariants.baseUnitCode,
      variantStatus: productVariants.status,
      variantCreatedAt: productVariants.createdAt,
      trackingMode: stockPools.trackingMode,
      poolOnHand: stockPools.onHandQuantity,
      poolReserved: stockPools.reservedQuantity,
      poolUpdatedAt: stockPools.updatedAt,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .leftJoin(stockPools, eq(stockPools.variantId, productVariants.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(productVariants.createdAt), desc(productVariants.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);

  const warehouseVariantIds = page
    .filter((row) => row.trackingMode === "WAREHOUSE")
    .map((row) => row.variantId);

  const warehouseAggMap = new Map<
    string,
    { totalOnHand: string; count: number; maxUpdatedAt: Date | null }
  >();

  if (warehouseVariantIds.length > 0) {
    const aggConditions: SQL[] = [inArray(warehouseStock.variantId, warehouseVariantIds)];
    if (query.warehouseId) {
      aggConditions.push(eq(warehouseStock.warehouseId, query.warehouseId));
    }

    const aggRows = await db
      .select({
        variantId: warehouseStock.variantId,
        totalOnHand: sql<string>`COALESCE(SUM(${warehouseStock.onHandQuantity}), 0)::text`,
        count: sql<number>`COUNT(*)::int`,
        maxUpdatedAt: sql<Date | null>`MAX(${warehouseStock.updatedAt})`,
      })
      .from(warehouseStock)
      .where(and(...aggConditions))
      .groupBy(warehouseStock.variantId);

    for (const agg of aggRows) {
      warehouseAggMap.set(agg.variantId, {
        totalOnHand: agg.totalOnHand,
        count: agg.count,
        maxUpdatedAt: agg.maxUpdatedAt ? new Date(agg.maxUpdatedAt) : null,
      });
    }
  }

  return {
    data: page.map((row) => {
      const mode = row.trackingMode ?? "CENTRAL";
      const reserved = q(row.poolReserved);
      const whAgg = warehouseAggMap.get(row.variantId);
      const onHand = mode === "CENTRAL" ? q(row.poolOnHand) : q(whAgg?.totalOnHand);
      const available = onHand.minus(reserved);
      const updatedAtDate =
        mode === "WAREHOUSE" && whAgg?.maxUpdatedAt && (!row.poolUpdatedAt || whAgg.maxUpdatedAt > row.poolUpdatedAt)
          ? whAgg.maxUpdatedAt
          : row.poolUpdatedAt;

      return {
        variantId: row.variantId,
        productId: row.productId,
        productName: row.productName,
        productSlug: row.productSlug,
        sku: row.sku,
        barcode: row.barcode,
        baseUnitCode: row.baseUnitCode,
        variantStatus: row.variantStatus,
        trackingMode: mode,
        onHand: formatQuantity(onHand),
        reserved: formatQuantity(reserved),
        available: formatQuantity(available),
        warehouseCount: whAgg?.count ?? 0,
        updatedAt: updatedAtDate ? updatedAtDate.toISOString() : null,
      };
    }),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.variantCreatedAt, last.variantId)
        : null,
  };
}
