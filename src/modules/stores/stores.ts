import { and, desc, eq, isNotNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { storeProducts, storeSettings, stores, userStoreAccess } from "@/db/schema";
import { recordAudit, type Actor } from "@/server/audit";
import {
  isGlobalAdmin,
  type GlobalRole,
  type SessionUser,
  type StoreRole,
} from "@/server/authz";
import { mapWriteError } from "@/server/db-errors";
import { getDb, type Executor } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  StoreDetail,
  StoreDto,
  StoreListQuery,
  StoreSettingsDto,
  type StoreInput,
  type StorePatch,
  type StoreSettingsPatch,
} from "./schemas";

type StoreRow = typeof stores.$inferSelect;
type SettingsRow = typeof storeSettings.$inferSelect;
type StoreDtoShape = z.infer<typeof StoreDto>;
type StoreDetailShape = z.infer<typeof StoreDetail>;
type StoreSettingsShape = z.infer<typeof StoreSettingsDto>;

function toStoreDto(row: StoreRow, role: GlobalRole | StoreRole): StoreDtoShape {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    archivedBy: row.archivedBy,
    role,
  };
}

export function toSettingsDto(row: SettingsRow): StoreSettingsShape {
  return {
    storeId: row.storeId,
    reservationPolicyType: row.reservationPolicyType,
    automaticReservationTtlSeconds: row.automaticReservationTtlSeconds,
    currencyCode: row.currencyCode,
    timezone: row.timezone,
    stockCacheDurationSeconds: row.stockCacheDurationSeconds,
    webhookRetryConfig: row.webhookRetryConfig ?? null,
    reconciliationConfig: row.reconciliationConfig ?? null,
    extras: row.extras ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function storeNotFound(): AppError {
  return new AppError(
    404,
    ProblemCode.NOT_FOUND,
    "Store not found",
    "No store with that id is visible to this user.",
  );
}

function storeArchived(): AppError {
  return new AppError(
    409,
    ProblemCode.STORE_ARCHIVED,
    "Store archived",
    "Archived stores cannot be modified. Unarchive the store first.",
  );
}

/**
 * Lock the store row for the rest of the transaction. Serialises concurrent
 * administrative changes to one store (status, settings, defaults, members).
 */
export async function lockStore(tx: Executor, storeId: string): Promise<StoreRow> {
  const [row] = await tx
    .select()
    .from(stores)
    .where(eq(stores.id, storeId))
    .for("update");
  if (!row) throw storeNotFound();
  return row;
}

export function assertStoreActive(row: StoreRow): void {
  if (row.status === "ARCHIVED") throw storeArchived();
}

/** The HYBRID policy is schema-ready but undefined until ERP lifecycles are known. */
function assertSupportedPolicy(policy: string | undefined): void {
  if (policy === "HYBRID") {
    throw new AppError(
      422,
      ProblemCode.RESERVATION_POLICY_UNSUPPORTED,
      "Reservation policy unsupported",
      "The HYBRID reservation policy is not available yet. Use MANUAL or AUTOMATIC.",
    );
  }
}

/**
 * Stores visible to the caller: every store for global OWNER/ADMIN, otherwise
 * only stores with a `user_store_access` row. Ordered `(created_at, id) DESC`.
 */
export async function listStores(
  user: SessionUser,
  query: z.infer<typeof StoreListQuery>,
): Promise<{ data: StoreDtoShape[]; nextCursor: string | null }> {
  const conditions: SQL[] = [];
  if (query.status) conditions.push(eq(stores.status, query.status));
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${stores.createdAt}, ${stores.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const db = getDb();
  let rows: { store: StoreRow; role: GlobalRole | StoreRole }[];

  if (isGlobalAdmin(user)) {
    const result = await db
      .select()
      .from(stores)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(stores.createdAt), desc(stores.id))
      .limit(query.limit + 1);
    rows = result.map((store) => ({ store, role: user.role }));
  } else {
    rows = await db
      .select({ store: stores, role: userStoreAccess.role })
      .from(stores)
      .innerJoin(
        userStoreAccess,
        and(
          eq(userStoreAccess.storeId, stores.id),
          eq(userStoreAccess.userId, user.id),
        ),
      )
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(stores.createdAt), desc(stores.id))
      .limit(query.limit + 1);
  }

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map((row) => toStoreDto(row.store, row.role)),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.store.createdAt, last.store.id)
        : null,
  };
}

/** Store detail with settings. Callers must authorize the store first. */
export async function getStore(
  storeId: string,
  role: GlobalRole | StoreRole,
): Promise<StoreDetailShape> {
  const [row] = await getDb()
    .select({ store: stores, settings: storeSettings })
    .from(stores)
    .leftJoin(storeSettings, eq(storeSettings.storeId, stores.id))
    .where(eq(stores.id, storeId))
    .limit(1);
  if (!row) throw storeNotFound();
  return {
    ...toStoreDto(row.store, role),
    settings: row.settings ? toSettingsDto(row.settings) : null,
  };
}

/** Create a store and its settings row atomically. Global admin only. */
export async function createStore(
  actor: Actor & { role: GlobalRole },
  input: StoreInput,
): Promise<StoreDetailShape> {
  assertSupportedPolicy(input.settings?.reservationPolicyType);

  try {
    return await getDb().transaction(async (tx) => {
      const [store] = await tx
        .insert(stores)
        .values({ name: input.name, slug: input.slug })
        .returning();
      const [settings] = await tx
        .insert(storeSettings)
        .values({ storeId: store!.id, ...input.settings })
        .returning();

      const detail = {
        ...toStoreDto(store!, actor.role),
        settings: toSettingsDto(settings!),
      };
      await recordAudit(tx, actor, {
        action: "store.created",
        entityType: "store",
        entityId: store!.id,
        after: detail,
      });
      return detail;
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    mapWriteError(error, {
      conflictDetail: `A store with slug "${input.slug}" already exists.`,
    });
  }
}

/**
 * Rename, re-slug, archive or unarchive a store. Archived stores accept only
 * an unarchive (optionally combined with other field changes).
 */
export async function updateStore(
  actor: Actor & { role: GlobalRole },
  storeId: string,
  input: StorePatch,
): Promise<StoreDetailShape> {
  try {
    await getDb().transaction(async (tx) => {
      const existing = await lockStore(tx, storeId);
      const unarchiving = existing.status === "ARCHIVED" && input.status === "ACTIVE";
      if (existing.status === "ARCHIVED" && !unarchiving) {
        const hasChanges =
          (input.name !== undefined && input.name !== existing.name) ||
          (input.slug !== undefined && input.slug !== existing.slug);
        if (hasChanges) throw storeArchived();
      }

      const patch: Partial<typeof stores.$inferInsert> = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.slug !== undefined) patch.slug = input.slug;
      if (input.status !== undefined && input.status !== existing.status) {
        patch.status = input.status;
        if (input.status === "ARCHIVED") {
          patch.archivedAt = new Date();
          patch.archivedBy = actor.userId;
        } else {
          patch.archivedAt = null;
          patch.archivedBy = null;
        }
      }
      if (Object.keys(patch).length === 0) return;
      patch.updatedAt = new Date();

      const [updated] = await tx
        .update(stores)
        .set(patch)
        .where(eq(stores.id, storeId))
        .returning();

      const action =
        patch.status === "ARCHIVED"
          ? "store.archived"
          : patch.status === "ACTIVE"
            ? "store.unarchived"
            : "store.updated";
      await recordAudit(tx, actor, {
        action,
        entityType: "store",
        entityId: storeId,
        before: toStoreDto(existing, actor.role),
        after: toStoreDto(updated!, actor.role),
      });
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    mapWriteError(error, {
      conflictDetail: `A store with slug "${input.slug}" already exists.`,
    });
  }
  return getStore(storeId, actor.role);
}

/**
 * Update (or create, for stores that predate settings) the store settings.
 *
 * Changing `currencyCode` while any store product carries a price would
 * silently reinterpret those minor-unit amounts, so it is rejected with
 * `STORE_REPRICING_REQUIRED` (D-009). The settings row is locked `FOR UPDATE`;
 * price writes lock it `FOR SHARE`, so the check cannot race a price write.
 */
export async function updateStoreSettings(
  actor: Actor,
  storeId: string,
  input: StoreSettingsPatch,
): Promise<StoreSettingsShape> {
  assertSupportedPolicy(input.reservationPolicyType);

  return getDb().transaction(async (tx) => {
    const store = await lockStore(tx, storeId);
    assertStoreActive(store);

    const [existing] = await tx
      .select()
      .from(storeSettings)
      .where(eq(storeSettings.storeId, storeId))
      .for("update");

    const currentCurrency = existing?.currencyCode;
    if (
      input.currencyCode !== undefined &&
      currentCurrency !== undefined &&
      input.currencyCode !== currentCurrency
    ) {
      const [priced] = await tx
        .select({ id: storeProducts.id })
        .from(storeProducts)
        .where(
          and(
            eq(storeProducts.storeId, storeId),
            isNotNull(storeProducts.priceMinorUnits),
          ),
        )
        .limit(1);
      if (priced) {
        throw new AppError(
          409,
          ProblemCode.STORE_REPRICING_REQUIRED,
          "Repricing required",
          `Store products are priced in ${currentCurrency}. Clear or reprice them before changing the store currency.`,
        );
      }
    }

    const now = new Date();
    const [row] = existing
      ? await tx
          .update(storeSettings)
          .set({ ...input, updatedAt: now })
          .where(eq(storeSettings.storeId, storeId))
          .returning()
      : await tx
          .insert(storeSettings)
          .values({ storeId, ...input })
          .returning();

    const after = toSettingsDto(row!);
    await recordAudit(tx, actor, {
      action: existing ? "store_settings.updated" : "store_settings.created",
      entityType: "store_settings",
      entityId: storeId,
      before: existing ? toSettingsDto(existing) : null,
      after,
    });
    return after;
  });
}
