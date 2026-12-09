import { getSql } from "@/server/db";
import { getRequestId, problemResponse, ProblemCode } from "@/server/errors";
import { jsonResponse } from "@/server/http";
import { logger } from "@/server/logger";

/**
 * GET /api/v1/health - liveness/readiness probe.
 * Returns 503 with a problem+json body when the database is unreachable.
 */
export async function GET(request: Request) {
  const requestId = getRequestId(request);
  const startedAt = Date.now();

  try {
    const sql = getSql();
    await sql`select 1`;
    return jsonResponse(
      {
        status: "ok",
        database: "ok",
        timestamp: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
      },
      { requestId, headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    logger.error("health.database_check_failed", {
      requestId,
      error: error instanceof Error ? error.message : String(error),
    });
    return problemResponse(
      503,
      ProblemCode.SERVICE_UNAVAILABLE,
      "Service unavailable",
      {
        detail: "Database health check failed.",
        instance: "/api/v1/health",
        requestId,
        headers: { "cache-control": "no-store" },
      },
    );
  }
}

