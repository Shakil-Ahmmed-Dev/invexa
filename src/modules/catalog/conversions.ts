import { and, asc, eq } from "drizzle-orm";
import Decimal from "decimal.js";
import { z } from "zod";
import { productVariants, units, variantUnitConversions } from "@/db/schema";
import { getDb } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { UnitConversionDto, type UnitConversionUpsert } from "./schemas";

type ConversionRow = typeof variantUnitConversions.$inferSelect;
type UnitConversionDtoShape = z.infer<typeof UnitConversionDto>;

function toDto(row: ConversionRow): UnitConversionDtoShape {
  return {
    id: row.id,
    variantId: row.variantId,
    unitCode: row.unitCode,
    factorToBase: row.factorToBase,
    createdAt: row.createdAt.toISOString(),
  };
}

async function getVariant(variantId: string) {
  const [variant] = await getDb()
    .select({
      id: productVariants.id,
      baseUnitCode: productVariants.baseUnitCode,
      measurementDimension: productVariants.measurementDimension,
    })
    .from(productVariants)
    .where(eq(productVariants.id, variantId))
    .limit(1);
  if (!variant) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Variant not found",
      `No variant exists with id "${variantId}".`,
    );
  }
  return variant;
}

export async function listUnitConversions(
  variantId: string,
): Promise<{ data: UnitConversionDtoShape[] }> {
  await getVariant(variantId);
  const rows = await getDb()
    .select()
    .from(variantUnitConversions)
    .where(eq(variantUnitConversions.variantId, variantId))
    .orderBy(asc(variantUnitConversions.unitCode));
  return { data: rows.map(toDto) };
}

export async function upsertUnitConversion(
  variantId: string,
  input: z.infer<typeof UnitConversionUpsert>,
): Promise<UnitConversionDtoShape> {
  const variant = await getVariant(variantId);

  if (input.unitCode === variant.baseUnitCode) {
    throw new AppError(
      422,
      ProblemCode.VALIDATION_FAILED,
      "Invalid conversion",
      "The base unit conversion is implicit and cannot be stored.",
    );
  }

  const [unit] = await getDb()
    .select({ dimension: units.dimension })
    .from(units)
    .where(eq(units.code, input.unitCode))
    .limit(1);
  if (!unit) {
    throw new AppError(
      422,
      ProblemCode.VALIDATION_FAILED,
      "Invalid unit",
      `No unit exists with code "${input.unitCode}".`,
    );
  }
  if (unit.dimension !== variant.measurementDimension) {
    throw new AppError(
      422,
      ProblemCode.UNIT_DIMENSION_MISMATCH,
      "Unit dimension mismatch",
      `Unit "${input.unitCode}" measures ${unit.dimension}, but the variant measures ${variant.measurementDimension}.`,
    );
  }

  const factor = new Decimal(input.factorToBase);
  if (!factor.isFinite() || factor.lte(0)) {
    throw new AppError(
      422,
      ProblemCode.CONVERSION_FACTOR_INVALID,
      "Invalid conversion factor",
      "The conversion factor must be a positive decimal.",
    );
  }
  if (factor.gte(new Decimal("1e15"))) {
    throw new AppError(
      422,
      ProblemCode.CONVERSION_FACTOR_INVALID,
      "Invalid conversion factor",
      "The conversion factor exceeds the supported NUMERIC(18,3) range.",
    );
  }
  const normalizedFactor = factor.toFixed(3);

  const [row] = await getDb()
    .insert(variantUnitConversions)
    .values({
      variantId,
      unitCode: input.unitCode,
      factorToBase: normalizedFactor,
    })
    .onConflictDoUpdate({
      target: [variantUnitConversions.variantId, variantUnitConversions.unitCode],
      set: { factorToBase: normalizedFactor },
    })
    .returning();
  return toDto(row!);
}

export async function deleteUnitConversion(
  variantId: string,
  unitCode: string,
): Promise<void> {
  await getVariant(variantId);
  const deleted = await getDb()
    .delete(variantUnitConversions)
    .where(
      and(
        eq(variantUnitConversions.variantId, variantId),
        eq(variantUnitConversions.unitCode, unitCode),
      ),
    )
    .returning({ id: variantUnitConversions.id });

  if (deleted.length === 0) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Conversion not found",
      `No conversion exists for unit "${unitCode}" on this variant.`,
    );
  }
}
