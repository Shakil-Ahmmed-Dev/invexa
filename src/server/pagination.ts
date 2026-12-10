import { z } from "zod";
import { AppError, ProblemCode } from "./errors";

/**
 * Opaque keyset-pagination cursor. Ordering is always
 * `(created_at DESC, id DESC)`, so the cursor only needs those two values.
 * Clients must treat the encoded value as opaque.
 */

const CursorPayload = z.object({
  v: z.literal(1),
  createdAt: z.iso.datetime(),
  id: z.string().min(1),
});

export interface Cursor {
  createdAt: Date;
  id: string;
}

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

/** Shared query fields for paginated collection endpoints. */
export const paginationQuery = {
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  cursor: z.string().min(1).optional(),
};

export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(
    JSON.stringify({ v: 1, createdAt: createdAt.toISOString(), id }),
    "utf8",
  ).toString("base64url");
}

export function decodeCursor(cursor: string): Cursor {
  try {
    const parsed = CursorPayload.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
    return { createdAt: new Date(parsed.createdAt), id: parsed.id };
  } catch {
    throw new AppError(
      400,
      ProblemCode.INVALID_CURSOR,
      "Invalid cursor",
      "The pagination cursor is malformed. Omit it to start from the beginning.",
    );
  }
}
