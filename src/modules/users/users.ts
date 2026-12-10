import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { user } from "@/db/schema";
import { recordAudit, type Actor } from "@/server/audit";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { mapWriteError } from "@/server/db-errors";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import type {
  UserCreateInput,
  UserDtoShape,
  UserListQueryInput,
  UserUpdateInput,
} from "./schemas";

type UserRow = typeof user.$inferSelect;

function toUserDto(row: UserRow): UserDtoShape {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    mustChangePassword: row.mustChangePassword,
    emailVerified: row.emailVerified,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listUsers(
  query: UserListQueryInput,
): Promise<{ data: UserDtoShape[]; nextCursor: string | null }> {
  const conditions: SQL[] = [];
  if (query.role) conditions.push(eq(user.role, query.role));
  if (query.q) {
    const pattern = `%${query.q}%`;
    const match = or(ilike(user.name, pattern), ilike(user.email, pattern));
    if (match) conditions.push(match);
  }
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${user.createdAt}, ${user.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id})`,
    );
  }

  const rows = await getDb()
    .select()
    .from(user)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(user.createdAt), desc(user.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);

  return {
    data: page.map(toUserDto),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

export async function getUserById(userId: string): Promise<UserDtoShape> {
  const [row] = await getDb()
    .select()
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  if (!row) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "User not found",
      `No user exists with id "${userId}".`,
    );
  }
  return toUserDto(row);
}

export async function createUser(
  actor: Actor,
  input: UserCreateInput,
): Promise<UserDtoShape> {
  const db = getDb();
  const [existing] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, input.email))
    .limit(1);

  if (existing) {
    throw new AppError(
      409,
      ProblemCode.CONFLICT,
      "User already exists",
      `A user with email "${input.email}" already exists.`,
    );
  }

  try {
    await getAuth().api.signUpEmail({
      body: {
        email: input.email,
        password: input.password,
        name: input.name,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/exist|duplicate|already/i.test(message)) {
      throw new AppError(
        409,
        ProblemCode.CONFLICT,
        "User already exists",
        `A user with email "${input.email}" already exists.`,
      );
    }
    throw new AppError(
      400,
      ProblemCode.BAD_REQUEST,
      "Could not create user",
      message,
    );
  }

  try {
    return await db.transaction(async (tx) => {
      const [created] = await tx
        .update(user)
        .set({
          role: input.role,
          mustChangePassword: input.mustChangePassword,
          emailVerified: true,
          updatedAt: new Date(),
        })
        .where(eq(user.email, input.email))
        .returning();

      if (!created) {
        throw new AppError(
          500,
          ProblemCode.INTERNAL_ERROR,
          "User creation failed",
          "User record was not persisted.",
        );
      }

      const dto = toUserDto(created);
      await recordAudit(tx, actor, {
        action: "user.created",
        entityType: "user",
        entityId: created.id,
        before: null,
        after: dto,
      });

      return dto;
    });
  } catch (error) {
    mapWriteError(error, {
      conflictDetail: `A user with email "${input.email}" already exists.`,
    });
  }
}

export async function updateUser(
  actor: Actor,
  userId: string,
  input: UserUpdateInput,
): Promise<UserDtoShape> {
  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(user)
      .where(eq(user.id, userId))
      .for("update");

    if (!existing) {
      throw new AppError(
        404,
        ProblemCode.NOT_FOUND,
        "User not found",
        `No user exists with id "${userId}".`,
      );
    }

    if (
      existing.role === "OWNER" &&
      input.role !== undefined &&
      input.role !== "OWNER"
    ) {
      const owners = await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.role, "OWNER"))
        .for("update");
      if (owners.length <= 1) {
        throw new AppError(
          409,
          ProblemCode.CONFLICT,
          "Last owner protected",
          "At least one OWNER user must remain on the platform.",
        );
      }
    }

    const patch: Partial<typeof user.$inferInsert> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.role !== undefined) patch.role = input.role;
    if (input.mustChangePassword !== undefined) {
      patch.mustChangePassword = input.mustChangePassword;
    }

    if (Object.keys(patch).length === 0) return toUserDto(existing);
    patch.updatedAt = new Date();

    const [updated] = await tx
      .update(user)
      .set(patch)
      .where(eq(user.id, userId))
      .returning();

    const after = toUserDto(updated!);
    await recordAudit(tx, actor, {
      action: "user.updated",
      entityType: "user",
      entityId: userId,
      before: toUserDto(existing),
      after,
    });

    return after;
  });
}
