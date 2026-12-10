import Decimal from "decimal.js";
import { inArray, sql } from "drizzle-orm";
import { productVariants, stockPools, warehouseStock } from "@/db/schema";
import { formatQuantity } from "@/lib/quantity";
import { q } from "@/modules/inventory/stock";
import { getDb } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { expireDueForVariants } from "./expiry";
import type { AvailabilityShape } from "./schemas";

/**
 * Compute store availability for a batch of variants. Lazily expires any due
 * reservations touching those variants first so released stock is immediately
 * reflected in `reserved` and `available`.
 */
export async function getStoreAvailability(
  storeId: string,
  variantIds: string[],
): Promise<AvailabilityShape> {
  const db = getDb();

  const existingVariants = await db
    .select({ id: productVariants.id })
    .from(productVariants)
    .where(inArray(productVariants.id, variantIds));

  const foundSet = new Set(existingVariants.map((row) => row.id));
  const missingId = variantIds.find((id) => !foundSet.has(id));
  if (missingId) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Variant not found",
      `No variant exists with id "${missingId}".`,
    );
  }

  await expireDueForVariants(variantIds);

  const pools = await db
    .select()
    .from(stockPools)
    .where(inArray(stockPools.variantId, variantIds));

  const poolByVariant = new Map(pools.map((pool) => [pool.variantId, pool]));
  const warehouseVariantIds = pools
    .filter((pool) => pool.trackingMode === "WAREHOUSE")
    .map((pool) => pool.variantId);

  const warehouseSumByVariant = new Map<string, Decimal>();
  if (warehouseVariantIds.length > 0) {
    const sums = await db
      .select({
        variantId: warehouseStock.variantId,
        total: sql<string>`coalesce(sum(${warehouseStock.onHandQuantity}), 0)::text`,
      })
      .from(warehouseStock)
      .where(inArray(warehouseStock.variantId, warehouseVariantIds))
      .groupBy(warehouseStock.variantId);

    for (const row of sums) {
      warehouseSumByVariant.set(row.variantId, q(row.total));
    }
  }

  const data = variantIds.map((variantId) => {
    const pool = poolByVariant.get(variantId);
    const trackingMode = pool?.trackingMode ?? "CENTRAL";
    const onHand =
      trackingMode === "WAREHOUSE"
        ? (warehouseSumByVariant.get(variantId) ?? new Decimal(0))
        : q(pool?.onHandQuantity);
    const reserved = q(pool?.reservedQuantity);
    const available = Decimal.max(onHand.minus(reserved), 0);

    return {
      variantId,
      trackingMode,
      onHand: formatQuantity(onHand),
      reserved: formatQuantity(reserved),
      available: formatQuantity(available),
    };
  });

  return {
    storeId,
    data,
    asOf: new Date().toISOString(),
  };
}
