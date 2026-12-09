import { and, eq } from "drizzle-orm";
import { stores, userStoreAccess } from "@/db/schema";
import { getAuth } from "./auth";
import { getDb } from "./db";
import { AppError, ProblemCode } from "./errors";
import { enforceRateLimit } from "./rate-limit";

export type GlobalRole = "OWNER" | "ADMIN" | "STORE_MANAGER" | "VIEWER";
export type StoreRole = "STORE_MANAGER" | "VIEWER";

const GLOBAL_ROLES: readonly GlobalRole[] = [
  "OWNER",
  "ADMIN",
  "STORE_MANAGER",
  "VIEWER",
];

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: GlobalRole;
  mustChangePassword: boolean;
}

export interface StoreAuthorization {
  user: SessionUser;
  store: { id: string; name: string; slug: string; status: "ACTIVE" | "ARCHIVED" };
  /** Global OWNER/ADMIN, or the store-scoped role from `user_store_access`. */
  role: GlobalRole | StoreRole;
}

function toGlobalRole(value: unknown): GlobalRole {
  return typeof value === "string" && GLOBAL_ROLES.includes(value as GlobalRole)
    ? (value as GlobalRole)
    : "VIEWER";
}

/**
 * Resolve the Better Auth session for a request, or null when unauthenticated.
 */
export async function getSessionUser(request: Request): Promise<SessionUser | null> {
  let session: Awaited<
    ReturnType<ReturnType<typeof getAuth>["api"]["getSession"]>
  >;
  try {
    session = await getAuth().api.getSession({ headers: request.headers });
  } catch {
    throw new AppError(
      500,
      ProblemCode.INTERNAL_ERROR,
      "Internal server error",
      "Session lookup failed.",
    );
  }

  if (!session) return null;
  const user = session.user as typeof session.user & {
    role?: string;
    mustChangePassword?: boolean;
  };
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: toGlobalRole(user.role),
    mustChangePassword: user.mustChangePassword ?? false,
  };
}

export async function requireUser(request: Request): Promise<SessionUser> {
  const user = await getSessionUser(request);
  if (!user) {
    throw new AppError(
      401,
      ProblemCode.UNAUTHORIZED,
      "Unauthorized",
      "A valid session is required.",
    );
  }
  await enforceRateLimit({
    identityType: "USER",
    identityId: user.id,
    bucket: "dashboard",
  });
  return user;
}

export function isGlobalAdmin(user: SessionUser): boolean {
  return user.role === "OWNER" || user.role === "ADMIN";
}

/**
 * Platform administration (stores, warehouses, store membership, global
 * catalog writes) is restricted to global OWNER/ADMIN.
 */
export async function requireGlobalAdmin(
  request: Request,
  purpose = "perform this action",
): Promise<SessionUser> {
  const user = await requireUser(request);
  if (!isGlobalAdmin(user)) {
    throw new AppError(
      403,
      ProblemCode.FORBIDDEN,
      "Forbidden",
      `OWNER or ADMIN role is required to ${purpose}.`,
    );
  }
  return user;
}

/** Global catalog writes are restricted to OWNER/ADMIN. */
export async function requireCatalogAdmin(request: Request): Promise<SessionUser> {
  return requireGlobalAdmin(request, "modify the global catalog");
}

/**
 * Server-side store authorization. Missing access is reported as 404 so a user
 * cannot probe which stores exist; insufficient write access is 403.
 */
export async function authorizeStore(
  user: SessionUser,
  storeId: string,
  options: { write?: boolean } = {},
): Promise<StoreAuthorization> {
  const db = getDb();
  const [store] = await db
    .select({
      id: stores.id,
      name: stores.name,
      slug: stores.slug,
      status: stores.status,
    })
    .from(stores)
    .where(eq(stores.id, storeId))
    .limit(1);

  if (!store) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Store not found",
      "No store with that id is visible to this user.",
    );
  }

  let role: GlobalRole | StoreRole;
  if (isGlobalAdmin(user)) {
    role = user.role;
  } else {
    const [access] = await db
      .select({ role: userStoreAccess.role })
      .from(userStoreAccess)
      .where(
        and(
          eq(userStoreAccess.userId, user.id),
          eq(userStoreAccess.storeId, storeId),
        ),
      )
      .limit(1);
    if (!access) {
      throw new AppError(
        404,
        ProblemCode.NOT_FOUND,
        "Store not found",
        "No store with that id is visible to this user.",
      );
    }
    role = access.role;
  }

  if (options.write) {
    if (store.status === "ARCHIVED") {
      throw new AppError(
        409,
        ProblemCode.STORE_ARCHIVED,
        "Store archived",
        "Archived stores cannot be modified.",
      );
    }
    if (role === "VIEWER") {
      throw new AppError(
        403,
        ProblemCode.FORBIDDEN,
        "Forbidden",
        "STORE_MANAGER or higher is required to modify this store.",
      );
    }
  }

  return { user, store, role };
}
