import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { categories } from "@/db/schema";
import { mapWriteError } from "@/server/db-errors";
import { getDb, getSql } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  CategoryDto,
  CategoryListQuery,
  type CategoryInput,
  type CategoryPatch,
} from "./schemas";

type CategoryRow = typeof categories.$inferSelect;
type CategoryDtoShape = z.infer<typeof CategoryDto>;

function toDto(row: CategoryRow): CategoryDtoShape {
  return {
    id: row.id,
    parentId: row.parentId,
    name: row.name,
    slug: row.slug,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function getRow(id: string): Promise<CategoryRow> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(categories)
    .where(eq(categories.id, id))
    .limit(1);
  if (!row) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Category not found",
      `No category exists with id "${id}".`,
    );
  }
  return row;
}

/** True when `candidateParentId` is the category itself or one of its descendants. */
async function wouldCreateCycle(
  categoryId: string,
  candidateParentId: string,
): Promise<boolean> {
  if (categoryId === candidateParentId) return true;
  const rows = await getSql()<{ id: string }[]>`
    with recursive descendants as (
      select id from categories where parent_id = ${categoryId}
      union all
      select c.id from categories c join descendants d on c.parent_id = d.id
    )
    select id from descendants where id = ${candidateParentId}
    limit 1
  `;
  return rows.length > 0;
}

async function assertParentUsable(
  categoryId: string | null,
  parentId: string,
): Promise<void> {
  const db = getDb();
  const [parent] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.id, parentId))
    .limit(1);
  if (!parent) {
    throw new AppError(
      422,
      ProblemCode.VALIDATION_FAILED,
      "Invalid parent category",
      `No category exists with id "${parentId}".`,
    );
  }
  if (categoryId && (await wouldCreateCycle(categoryId, parentId))) {
    throw new AppError(
      422,
      ProblemCode.CATEGORY_CYCLE_DETECTED,
      "Category cycle detected",
      "A category cannot be moved under itself or one of its descendants.",
    );
  }
}

export async function listCategories(
  query: z.infer<typeof CategoryListQuery>,
): Promise<{ data: CategoryDtoShape[]; nextCursor: string | null }> {
  const db = getDb();
  const conditions: SQL[] = [];
  if (query.parentId) conditions.push(eq(categories.parentId, query.parentId));
  if (query.status) conditions.push(eq(categories.status, query.status));

  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${categories.createdAt}, ${categories.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await db
    .select()
    .from(categories)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(categories.createdAt), desc(categories.id))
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

export async function getCategory(id: string): Promise<CategoryDtoShape> {
  return toDto(await getRow(id));
}

export async function createCategory(input: CategoryInput): Promise<CategoryDtoShape> {
  const parentId = input.parentId ?? null;
  if (parentId) await assertParentUsable(null, parentId);

  try {
    const [row] = await getDb()
      .insert(categories)
      .values({
        name: input.name,
        slug: input.slug,
        parentId,
        status: input.status ?? "ACTIVE",
      })
      .returning();
    return toDto(row!);
  } catch (error) {
    mapWriteError(error, {
      conflictDetail: `A category with slug "${input.slug}" already exists.`,
    });
  }
}

export async function updateCategory(
  id: string,
  input: CategoryPatch,
): Promise<CategoryDtoShape> {
  const existing = await getRow(id);

  const patch: Partial<typeof categories.$inferInsert> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.slug !== undefined) patch.slug = input.slug;
  if (input.status !== undefined) patch.status = input.status;
  if (input.parentId !== undefined) {
    if (input.parentId === null) {
      patch.parentId = null;
    } else {
      await assertParentUsable(id, input.parentId);
      patch.parentId = input.parentId;
    }
  }

  if (Object.keys(patch).length === 0) return toDto(existing);
  patch.updatedAt = new Date();

  try {
    const [row] = await getDb()
      .update(categories)
      .set(patch)
      .where(eq(categories.id, id))
      .returning();
    return toDto(row!);
  } catch (error) {
    mapWriteError(error, {
      conflictDetail: `A category with slug "${input.slug}" already exists.`,
    });
  }
}
