import { eq } from "drizzle-orm";
import { z } from "zod";
import { units } from "@/db/schema";
import { mapWriteError } from "@/server/db-errors";
import { getDb } from "@/server/db";
import { UnitDto, UnitListQuery, type UnitInput } from "./schemas";

type UnitDtoShape = z.infer<typeof UnitDto>;

function toDto(row: typeof units.$inferSelect): UnitDtoShape {
  return {
    code: row.code,
    name: row.name,
    dimension: row.dimension,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listUnits(
  query: z.infer<typeof UnitListQuery>,
): Promise<{ data: UnitDtoShape[] }> {
  const rows = await getDb()
    .select()
    .from(units)
    .where(query.dimension ? eq(units.dimension, query.dimension) : undefined)
    .orderBy(units.dimension, units.code);
  return { data: rows.map(toDto) };
}

export async function createUnit(input: UnitInput): Promise<UnitDtoShape> {
  try {
    const [row] = await getDb()
      .insert(units)
      .values({
        code: input.code,
        name: input.name,
        dimension: input.dimension,
      })
      .returning();
    return toDto(row!);
  } catch (error) {
    mapWriteError(error, {
      conflictDetail: `A unit with code "${input.code}" already exists.`,
    });
  }
}
