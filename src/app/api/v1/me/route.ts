import { eq } from "drizzle-orm";
import { stores, userStoreAccess } from "@/db/schema";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { getRequestId, problemResponse, ProblemCode } from "@/server/errors";
import { jsonResponse } from "@/server/http";
import { logger } from "@/server/logger";

/**
 * GET /api/v1/me - current human session, global role and scoped store access.
 */
export async function GET(request: Request) {
  const requestId = getRequestId(request);

  let session: Awaited<ReturnType<ReturnType<typeof getAuth>["api"]["getSession"]>>;
  try {
    session = await getAuth().api.getSession({ headers: request.headers });
  } catch (error) {
    logger.error("me.session_lookup_failed", {
      requestId,
      error: error instanceof Error ? error.message : String(error),
    });
    return problemResponse(
      500,
      ProblemCode.INTERNAL_ERROR,
      "Internal server error",
      { instance: "/api/v1/me", requestId },
    );
  }

  if (!session) {
    return problemResponse(401, ProblemCode.UNAUTHORIZED, "Unauthorized", {
      detail: "A valid session is required.",
      instance: "/api/v1/me",
      requestId,
    });
  }

  const db = getDb();
  const access = await db
    .select({
      storeId: stores.id,
      storeName: stores.name,
      storeSlug: stores.slug,
      role: userStoreAccess.role,
    })
    .from(userStoreAccess)
    .innerJoin(stores, eq(stores.id, userStoreAccess.storeId))
    .where(eq(userStoreAccess.userId, session.user.id));

  const user = session.user as typeof session.user & {
    role?: string;
    mustChangePassword?: boolean;
  };

  return jsonResponse(
    {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role ?? "VIEWER",
        mustChangePassword: user.mustChangePassword ?? false,
      },
      stores: access,
    },
    { requestId },
  );
}

