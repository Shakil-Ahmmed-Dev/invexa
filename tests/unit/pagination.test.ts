import { describe, expect, it } from "vitest";
import { AppError } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";

describe("pagination cursor", () => {
  it("round-trips the (created_at, id) position", () => {
    const id = "018f2b9c-7a10-7b2a-9c3d-4e5f60718293";
    const createdAt = new Date("2026-12-09T12:34:56.789Z");
    const cursor = encodeCursor(createdAt, id);
    const decoded = decodeCursor(cursor);
    expect(decoded.id).toBe(id);
    expect(decoded.createdAt.toISOString()).toBe(createdAt.toISOString());
  });

  it("rejects malformed cursors with a stable error code", () => {
    for (const value of ["not-a-cursor", Buffer.from("{}").toString("base64url")]) {
      try {
        decodeCursor(value);
        throw new Error("expected decodeCursor to throw");
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).code).toBe("INVALID_CURSOR");
      }
    }
  });
});
