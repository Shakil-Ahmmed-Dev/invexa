import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { user, userStoreAccess } from "@/db/schema";
import { recordAudit, type Actor } from "@/server/audit";
import type { StoreRole } from "@/server/authz";
import { getDb } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { StoreMemberDto } from "./schemas";
import { assertStoreActive, lockStore } from "./stores";

type StoreMemberShape = z.infer<typeof StoreMemberDto>;

function toMemberDto(row: {
  storeId: string;
  userId: string;
  name: string;
  email: string;
  role: StoreRole;
  createdAt: Date;
}): StoreMemberShape {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

const memberColumns = {
  storeId: userStoreAccess.storeId,
  userId: userStoreAccess.userId,
  name: user.name,
  email: user.email,
  role: userStoreAccess.role,
  createdAt: userStoreAccess.createdAt,
};

/** Users with store-scoped access. Global OWNER/ADMIN are implicit and not listed. */
export async function listStoreMembers(
  storeId: string,
): Promise<{ data: StoreMemberShape[] }> {
  const rows = await getDb()
    .select(memberColumns)
    .from(userStoreAccess)
    .innerJoin(user, eq(user.id, userStoreAccess.userId))
    .where(eq(userStoreAccess.storeId, storeId))
    .orderBy(asc(user.email));
  return { data: rows.map(toMemberDto) };
}

/**
 * Grant or change a user's store-scoped role. Global OWNER/ADMIN already have
 * access to every store, so a scoped row for them is rejected as meaningless.
 */
export async function upsertStoreMember(
  actor: Actor,
  storeId: string,
  userId: string,
  role: StoreRole,
): Promise<StoreMemberShape> {
  return getDb().transaction(async (tx) => {
    assertStoreActive(await lockStore(tx, storeId));

    const [target] = await tx
      .select({ id: user.id, name: user.name, email: user.email, role: user.role })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1);
    if (!target) {
      throw new AppError(
        404,
        ProblemCode.NOT_FOUND,
        "User not found",
        `No user exists with id "${userId}".`,
      );
    }
    if (target.role === "OWNER" || target.role === "ADMIN") {
      throw new AppError(
        422,
        ProblemCode.VALIDATION_FAILED,
        "Global administrator",
        "OWNER and ADMIN users already have access to every store.",
      );
    }

    const [existing] = await tx
      .select(memberColumns)
      .from(userStoreAccess)
      .innerJoin(user, eq(user.id, userStoreAccess.userId))
      .where(
        and(eq(userStoreAccess.storeId, storeId), eq(userStoreAccess.userId, userId)),
      )
      .limit(1);

    const [row] = await tx
      .insert(userStoreAccess)
      .values({ storeId, userId, role })
      .onConflictDoUpdate({
        target: [userStoreAccess.userId, userStoreAccess.storeId],
        set: { role },
      })
      .returning();

    const after = toMemberDto({
      storeId,
      userId,
      name: target.name,
      email: target.email,
      role: row!.role,
      createdAt: row!.createdAt,
    });
    await recordAudit(tx, actor, {
      action: existing ? "store_member.role_changed" : "store_member.added",
      entityType: "user_store_access",
      entityId: `${storeId}:${userId}`,
      before: existing ? toMemberDto(existing) : null,
      after,
    });
    return after;
  });
}

/** Remove a user's store-scoped access. Allowed on archived stores. */
export async function removeStoreMember(
  actor: Actor,
  storeId: string,
  userId: string,
): Promise<void> {
  await getDb().transaction(async (tx) => {
    await lockStore(tx, storeId);
    const [existing] = await tx
      .select(memberColumns)
      .from(userStoreAccess)
      .innerJoin(user, eq(user.id, userStoreAccess.userId))
      .where(
        and(eq(userStoreAccess.storeId, storeId), eq(userStoreAccess.userId, userId)),
      )
      .limit(1);
    if (!existing) {
      throw new AppError(
        404,
        ProblemCode.NOT_FOUND,
        "Member not found",
        "That user has no access to this store.",
      );
    }

    await tx
      .delete(userStoreAccess)
      .where(
        and(eq(userStoreAccess.storeId, storeId), eq(userStoreAccess.userId, userId)),
      );

    await recordAudit(tx, actor, {
      action: "store_member.removed",
      entityType: "user_store_access",
      entityId: `${storeId}:${userId}`,
      before: toMemberDto(existing),
      after: null,
    });
  });
}
