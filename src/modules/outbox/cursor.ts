import { z } from "zod";
import { AppError, ProblemCode } from "@/server/errors";

const EventCursorPayload = z.object({
  v: z.literal(1),
  seq: z.number().int().nonnegative(),
});

export function encodeEventCursor(seq: number): string {
  return Buffer.from(JSON.stringify({ v: 1, seq }), "utf8").toString("base64url");
}

export function decodeEventCursor(cursor: string): number {
  try {
    const parsed = EventCursorPayload.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
    return parsed.seq;
  } catch {
    throw new AppError(
      400,
      ProblemCode.INVALID_CURSOR,
      "Invalid cursor",
      "The event feed cursor is malformed. Omit it to start from the beginning.",
    );
  }
}
