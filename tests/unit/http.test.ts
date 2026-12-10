import { describe, expect, it } from "vitest";
import { problemResponse, ProblemCode } from "@/server/errors";
import { timingSafeEqual } from "@/server/http";

describe("timingSafeEqual", () => {
  it("returns true for identical strings", () => {
    expect(timingSafeEqual("correct-secret", "correct-secret")).toBe(true);
  });

  it("returns false for different strings", () => {
    expect(timingSafeEqual("correct-secret", "wrong-secret")).toBe(false);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
  });

  it("returns false for different lengths", () => {
    expect(timingSafeEqual("short", "longer-secret")).toBe(false);
    expect(timingSafeEqual("", "x")).toBe(false);
  });
});

describe("problemResponse", () => {
  it("returns RFC 9457 problem+json with stable code", async () => {
    const response = problemResponse(401, ProblemCode.UNAUTHORIZED, "Unauthorized", {
      detail: "Missing session.",
      instance: "/api/v1/me",
      requestId: "req-123",
    });

    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toContain("application/problem+json");
    expect(response.headers.get("x-request-id")).toBe("req-123");

    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
      title: "Unauthorized",
      detail: "Missing session.",
      instance: "/api/v1/me",
      requestId: "req-123",
    });
    expect(typeof body.type).toBe("string");
  });
});
