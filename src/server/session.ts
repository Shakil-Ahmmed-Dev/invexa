import { cache } from "react";
import { headers } from "next/headers";
import { asc, eq } from "drizzle-orm";
import { stores, userStoreAccess } from "@/db/schema";
import { getAuth } from "@/server/auth";
import type { GlobalRole, StoreRole } from "@/server/authz";
import { getDb } from "@/server/db";

export interface SessionStoreAccess {
  storeId: string;
  storeName: string;
  storeSlug: string;
  storeStatus: "ACTIVE" | "ARCHIVED";
  role: GlobalRole | StoreRole;
}

export interface AuthenticatedSession {
  user: {
    id: string;
    name: string;
    email: string;
    role: GlobalRole;
    mustChangePassword: boolean;
  };
  stores: SessionStoreAccess[];
}

const VALID_ROLES: readonly GlobalRole[] = [
  "OWNER",
  "ADMIN",
  "STORE_MANAGER",
  "VIEWER",
];

function normalizeRole(value: unknown): GlobalRole {
  return typeof value === "string" && VALID_ROLES.includes(value as GlobalRole)
    ? (value as GlobalRole)
    : "VIEWER";
}

/**
 * Per-request cached server session + accessible stores resolver.
 * Must be invoked inside a `<Suspense>` boundary when `cacheComponents` is enabled.
 */
export const getServerSession = cache(
  async (): Promise<AuthenticatedSession | null> => {
    const requestHeaders = await headers();
    const session = await getAuth().api.getSession({ headers: requestHeaders });
    if (!session) return null;

    const rawUser = session.user as typeof session.user & {
      role?: string;
      mustChangePassword?: boolean;
    };
    const role = normalizeRole(rawUser.role);
    const isAdmin = role === "OWNER" || role === "ADMIN";
    const db = getDb();

    let accessibleStores: SessionStoreAccess[];
    if (isAdmin) {
      const allStores = await db
        .select({
          storeId: stores.id,
          storeName: stores.name,
          storeSlug: stores.slug,
          storeStatus: stores.status,
        })
        .from(stores)
        .orderBy(asc(stores.name));
      accessibleStores = allStores.map((s) => ({ ...s, role }));
    } else {
      const scoped = await db
        .select({
          storeId: stores.id,
          storeName: stores.name,
          storeSlug: stores.slug,
          storeStatus: stores.status,
          role: userStoreAccess.role,
        })
        .from(userStoreAccess)
        .innerJoin(stores, eq(stores.id, userStoreAccess.storeId))
        .where(eq(userStoreAccess.userId, rawUser.id))
        .orderBy(asc(stores.name));
      accessibleStores = scoped;
    }

    return {
      user: {
        id: rawUser.id,
        name: rawUser.name,
        email: rawUser.email,
        role,
        mustChangePassword: rawUser.mustChangePassword ?? false,
      },
      stores: accessibleStores,
    };
  },
);
