import { describe, expect, it } from "vitest";
import {
  generateApiKey,
  hashApiKey,
  parseApiKey,
  verifyApiKeyHash,
} from "@/modules/integrations/keys";
import {
  IntegrationClientCreate,
  IntegrationClientUpdate,
  IntegrationCredentialCreate,
  IntegrationCredentialRotate,
} from "@/modules/integrations/schemas";
import { AppError, ProblemCode, toProblemResponse } from "@/server/errors";
import { computeIdempotencyRequestHash } from "@/server/idempotency";
import { extractApiKey } from "@/server/integration-auth";
import { getWindowStart } from "@/server/rate-limit";

describe("integration API keys", () => {
  it("generates, parses, hashes, and verifies keys in constant time", () => {
    const generated = generateApiKey();
    expect(generated.keyPrefix).toMatch(/^invx_[0-9a-f]{12}$/);
    expect(generated.apiKey.startsWith(`${generated.keyPrefix}.`)).toBe(true);
    expect(generated.keyHash).toBe(hashApiKey(generated.apiKey));

    const parsed = parseApiKey(`  ${generated.apiKey}  `);
    expect(parsed).toEqual({
      keyPrefix: generated.keyPrefix,
      apiKey: generated.apiKey,
    });

    expect(verifyApiKeyHash(generated.apiKey, generated.keyHash)).toBe(true);
    expect(verifyApiKeyHash(`${generated.apiKey}x`, generated.keyHash)).toBe(false);
    expect(parseApiKey("not-a-valid-key")).toBeNull();
    expect(parseApiKey("invx_123.short")).toBeNull();
  });
});

describe("integration Zod schemas", () => {
  const storeId = "0190f5a4-0000-7000-8000-000000000001";

  it("validates client create and update contracts", () => {
    expect(
      IntegrationClientCreate.safeParse({
        storeId,
        name: "Grahok ERP",
        erpKey: "grahok-prod_1",
      }).success,
    ).toBe(true);

    expect(
      IntegrationClientCreate.safeParse({
        storeId,
        name: "Bad ERP",
        erpKey: "Bad Key!",
      }).success,
    ).toBe(false);

    expect(IntegrationClientUpdate.safeParse({}).success).toBe(false);
    expect(
      IntegrationClientUpdate.safeParse({ status: "ARCHIVED" }).success,
    ).toBe(true);
  });

  it("validates credential create and rotate contracts", () => {
    expect(
      IntegrationCredentialCreate.safeParse({
        scopes: ["catalog:read", "reservations:write"],
      }).success,
    ).toBe(true);

    expect(
      IntegrationCredentialCreate.safeParse({
        scopes: [],
      }).success,
    ).toBe(false);

    expect(
      IntegrationCredentialCreate.safeParse({
        scopes: ["unknown:scope"],
      }).success,
    ).toBe(false);

    const rotated = IntegrationCredentialRotate.safeParse({});
    expect(rotated.success).toBe(true);
    if (rotated.success) {
      expect(rotated.data.gracePeriodSeconds).toBe(0);
    }

    expect(
      IntegrationCredentialRotate.safeParse({ gracePeriodSeconds: 86_401 })
        .success,
    ).toBe(false);
  });
});

describe("rate limiting & problem headers", () => {
  it("truncates timestamps to fixed 1-minute UTC windows", () => {
    const t = new Date("2026-12-10T01:23:45.678Z");
    const start = getWindowStart(t, 60_000);
    expect(start.toISOString()).toBe("2026-12-10T01:23:00.000Z");
  });

  it("propagates custom headers from AppError to problem+json response", async () => {
    const err = new AppError(
      429,
      ProblemCode.RATE_LIMIT_EXCEEDED,
      "Too many requests",
      "Rate limit exceeded.",
      undefined,
      { "retry-after": "42", "x-ratelimit-remaining": "0" },
    );
    const res = toProblemResponse(err, {
      requestId: "req-429",
      instance: "/api/v1/integration/availability",
    });

    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect(res.headers.get("x-ratelimit-remaining")).toBe("0");
    expect(res.headers.get("content-type")).toContain("application/problem+json");
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe("RATE_LIMIT_EXCEEDED");
  });
});

describe("extractApiKey & idempotency request hash", () => {
  it("prefers X-Api-Key over Authorization Bearer", () => {
    const req1 = new Request("https://invexa.test/api/v1/integration/me", {
      headers: {
        "x-api-key": "invx_aabbccddeeff.secret",
        authorization: "Bearer invx_112233445566.other",
      },
    });
    expect(extractApiKey(req1)).toBe("invx_aabbccddeeff.secret");

    const req2 = new Request("https://invexa.test/api/v1/integration/me", {
      headers: { authorization: "Bearer invx_112233445566.other" },
    });
    expect(extractApiKey(req2)).toBe("invx_112233445566.other");

    const req3 = new Request("https://invexa.test/api/v1/integration/me");
    expect(extractApiKey(req3)).toBeNull();
  });

  it("hashes method, pathname, and rawBody deterministically", () => {
    const h1 = computeIdempotencyRequestHash(
      "POST",
      "/api/v1/integration/reservations",
      '{"a":1}',
    );
    const h2 = computeIdempotencyRequestHash(
      "post",
      "/api/v1/integration/reservations",
      '{"a":1}',
    );
    const h3 = computeIdempotencyRequestHash(
      "POST",
      "/api/v1/integration/reservations",
      '{"a":2}',
    );
    const h4 = computeIdempotencyRequestHash(
      "POST",
      "/api/v1/integration/reservations/123/cancel",
      '{"a":1}',
    );

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).not.toBe(h4);
  });
});
