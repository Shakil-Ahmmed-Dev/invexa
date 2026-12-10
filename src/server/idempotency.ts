import { createHash } from "node:crypto";
import { and, eq, lte } from "drizzle-orm";
import { idempotencyKeys } from "@/db/schema";
import { getDb } from "./db";
import { AppError, ProblemCode } from "./errors";
import { jsonResponse } from "./http";

export const IDEMPOTENCY_KEY_HEADER = "idempotency-key";
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

export function computeIdempotencyRequestHash(
  method: string,
  pathname: string,
  rawBody: string,
): string {
  return createHash("sha256")
    .update(`${method.toUpperCase()}\n${pathname}\n${rawBody}`, "utf8")
    .digest("hex");
}

function readIdempotencyKey(request: Request): string {
  const raw = request.headers.get(IDEMPOTENCY_KEY_HEADER);
  const key = raw?.trim() ?? "";
  if (key.length === 0) {
    throw new AppError(
      400,
      ProblemCode.IDEMPOTENCY_KEY_REQUIRED,
      "Idempotency-Key required",
      "A non-empty Idempotency-Key header is required for this endpoint.",
    );
  }
  if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new AppError(
      400,
      ProblemCode.VALIDATION_FAILED,
      "Invalid Idempotency-Key",
      `Idempotency-Key must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`,
    );
  }
  return key;
}

/**
 * Wrap a mutating integration endpoint with `(credentialId, idempotencyKey)`
 * replay/conflict protection (D-012).
 */
export async function withIdempotency(
  request: Request,
  context: { credentialId: string; requestId: string },
  handler: (
    rawBody: string,
  ) => Promise<{ status: number; body: Record<string, unknown> }>,
): Promise<Response> {
  const idempotencyKey = readIdempotencyKey(request);
  const rawBody = await request.text();
  const pathname = new URL(request.url).pathname;
  const requestHash = computeIdempotencyRequestHash(
    request.method,
    pathname,
    rawBody,
  );

  const db = getDb();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS);

  const tryClaim = async () => {
    const [claimed] = await db
      .insert(idempotencyKeys)
      .values({
        credentialId: context.credentialId,
        idempotencyKey,
        requestHash,
        status: "IN_PROGRESS",
        expiresAt,
      })
      .onConflictDoNothing({
        target: [idempotencyKeys.credentialId, idempotencyKeys.idempotencyKey],
      })
      .returning({
        credentialId: idempotencyKeys.credentialId,
      });
    return Boolean(claimed);
  };

  let claimed = await tryClaim();

  if (!claimed) {
    const [existing] = await db
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.credentialId, context.credentialId),
          eq(idempotencyKeys.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    if (existing && existing.expiresAt <= now) {
      await db
        .delete(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.credentialId, context.credentialId),
            eq(idempotencyKeys.idempotencyKey, idempotencyKey),
            lte(idempotencyKeys.expiresAt, now),
          ),
        );
      claimed = await tryClaim();
    }

    if (!claimed) {
      const [current] = existing && existing.expiresAt > now
        ? [existing]
        : await db
            .select()
            .from(idempotencyKeys)
            .where(
              and(
                eq(idempotencyKeys.credentialId, context.credentialId),
                eq(idempotencyKeys.idempotencyKey, idempotencyKey),
              ),
            )
            .limit(1);

      if (current) {
        if (current.requestHash !== requestHash) {
          throw new AppError(
            422,
            ProblemCode.IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY,
            "Idempotency key reused with different body",
            "This Idempotency-Key was already used with a different request payload.",
          );
        }
        if (current.status === "IN_PROGRESS") {
          throw new AppError(
            409,
            ProblemCode.IDEMPOTENCY_IN_PROGRESS,
            "Request in progress",
            "A request with this Idempotency-Key is currently being processed.",
          );
        }
        return jsonResponse(current.responseBody ?? {}, {
          status: current.responseStatus ?? 200,
          requestId: context.requestId,
          headers: { "idempotency-replayed": "true" },
        });
      }
      // If another concurrent request deleted the expired row and failed, retry claim once more.
      claimed = await tryClaim();
      if (!claimed) {
        throw new AppError(
          409,
          ProblemCode.IDEMPOTENCY_IN_PROGRESS,
          "Request in progress",
          "A request with this Idempotency-Key is currently being processed.",
        );
      }
    }
  }

  try {
    const result = await handler(rawBody);
    await db
      .update(idempotencyKeys)
      .set({
        status: "COMPLETED",
        responseStatus: result.status,
        responseBody: result.body,
        completedAt: new Date(),
      })
      .where(
        and(
          eq(idempotencyKeys.credentialId, context.credentialId),
          eq(idempotencyKeys.idempotencyKey, idempotencyKey),
        ),
      );

    return jsonResponse(result.body, {
      status: result.status,
      requestId: context.requestId,
    });
  } catch (error) {
    await db
      .delete(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.credentialId, context.credentialId),
          eq(idempotencyKeys.idempotencyKey, idempotencyKey),
          eq(idempotencyKeys.status, "IN_PROGRESS"),
        ),
      );
    throw error;
  }
}
