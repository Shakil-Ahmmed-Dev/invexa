import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { brands } from "@/db/schema";
import { mapWriteError } from "@/server/db-errors";
import { getDb } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  BrandDto,
  BrandListQuery,
  type BrandInput,
  type BrandPatch,
} from "./schemas";

type BrandRow = typeof brands.$inferSelect;
type BrandDtoShape = z.infer<typeof BrandDto>;

function toDto(row: BrandRow): BrandDtoShape {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function getRow(id: string): Promise<BrandRow> {
  const [row] = await getDb()
    .select()
    .from(brands)
    .where(eq(brands.id, id))
    .limit(1);
  if (!row) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Brand not found",
      `No brand exists with id "${id}".`,
    );
  }
  return row;
}

export async function listBrands(
  query: z.infer<typeof BrandListQuery>,
): Promise<{ data: BrandDtoShape[]; nextCursor: string | null }> {
  const conditions: SQL[] = [];
  if (query.status) conditions.push(eq(brands.status, query.status));
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${brands.createdAt}, ${brands.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await getDb()
    .select()
    .from(brands)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(brands.createdAt), desc(brands.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map(toDto),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

export async function getBrand(id: string): Promise<BrandDtoShape> {
  return toDto(await getRow(id));
}

export async function createBrand(input: BrandInput): Promise<BrandDtoShape> {
  try {
    const [row] = await getDb()
      .insert(brands)
      .values({
        name: input.name,
        slug: input.slug,
        status: input.status ?? "ACTIVE",
      })
      .returning();
    return toDto(row!);
  } catch (error) {
    mapWriteError(error, {
      conflictDetail: `A brand with slug "${input.slug}" already exists.`,
    });
  }
}

export async function updateBrand(
  id: string,
  input: BrandPatch,
): Promise<BrandDtoShape> {
  const existing = await getRow(id);

  const patch: Partial<typeof brands.$inferInsert> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.slug !== undefined) patch.slug = input.slug;
  if (input.status !== undefined) patch.status = input.status;

  if (Object.keys(patch).length === 0) return toDto(existing);
  patch.updatedAt = new Date();

  try {
    const [row] = await getDb()
      .update(brands)
      .set(patch)
      .where(eq(brands.id, id))
      .returning();
    return toDto(row!);
  } catch (error) {
    mapWriteError(error, {
      conflictDetail: `A brand with slug "${input.slug}" already exists.`,
    });
  }
}
