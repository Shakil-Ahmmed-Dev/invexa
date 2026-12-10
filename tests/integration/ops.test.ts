import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/server/db";
import { resetEnvCache } from "@/server/env";
import {
  connect,
  migrateDatabase,
  startTestDatabase,
  type TestDatabase,
} from "./helpers/db";

let database: TestDatabase;
let sql: Sql;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrateDatabase(database.url);
  sql = connect(database.url);

  process.env.DATABASE_URL = database.url;
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-value-32chars";
  process.env.CRON_SECRET = "integration-test-cron-secret";
  resetEnvCache();
}, 180_000);

afterAll(async () => {
  await closeDb();
  await sql?.end({ timeout: 5 });
  await database?.stop();
});

const suffix = () => randomUUID().replace(/-/g, "").slice(0, 10);

async function signUpAndGetCookie(role: "OWNER" | "ADMIN" | "VIEWER") {
  const { getAuth } = await import("@/server/auth");
  const auth = getAuth();
  const email = `ops-${role.toLowerCase()}-${suffix()}@example.test`;
  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: `Ops ${role}`,
        email,
        password: "Password123!",
      }),
    }),
  );
  expect(res.status).toBe(200);
  const setCookie = res.headers.get("set-cookie");
  if (!setCookie) {
    throw new Error("Expected set-cookie header from sign-up");
  }
  const cookie = setCookie.split(";")[0] ?? "";
  const [userRow] = await sql<{ id: string }[]>`
    update "user"
    set "role" = ${role}, "email_verified" = true
    where "email" = ${email}
    returning "id"
  `;
  if (!userRow) {
    throw new Error("Expected created user row");
  }
  return { userId: userRow.id, cookie };
}

describe("Phase 8 operations hardening routes", () => {
  it("serves health check with no-store and request correlation header", async () => {
    const healthRoute = await import("@/app/api/v1/health/route");
    const response = await healthRoute.GET(
      new Request("http://localhost:3000/api/v1/health", {
        headers: { "x-request-id": "ops-health-req-1" },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toBe("ops-health-req-1");
    const body = (await response.json()) as {
      status: string;
      database: string;
      durationMs: number;
    };
    expect(body.status).toBe("ok");
    expect(body.database).toBe("ok");
    expect(body.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("supports GET /api/internal/tick for Vercel Cron with CRON_SECRET auth", async () => {
    const tickRoute = await import("@/app/api/internal/tick/route");

    const unauth = await tickRoute.GET(
      new Request("http://localhost:3000/api/internal/tick"),
    );
    expect(unauth.status).toBe(401);

    const wrong = await tickRoute.GET(
      new Request("http://localhost:3000/api/internal/tick", {
        headers: { authorization: "Bearer wrong-secret" },
      }),
    );
    expect(wrong.status).toBe(401);

    const ok = await tickRoute.GET(
      new Request("http://localhost:3000/api/internal/tick", {
        headers: {
          authorization: "Bearer integration-test-cron-secret",
          "x-request-id": "ops-cron-tick-1",
        },
      }),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(ok.headers.get("x-request-id")).toBe("ops-cron-tick-1");
    const body = (await ok.json()) as {
      processed: number;
      failed: number;
      deadLettered: number;
      remaining: number;
      durationMs: number;
    };
    expect(typeof body.processed).toBe("number");
    expect(typeof body.failed).toBe("number");
    expect(typeof body.deadLettered).toBe("number");
    expect(typeof body.remaining).toBe("number");
    expect(body.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("enforces OWNER/ADMIN RBAC and returns live metrics + alerts on GET /api/v1/ops/metrics", async () => {
    const metricsRoute = await import("@/app/api/v1/ops/metrics/route");
    const { createStore } = await import("@/modules/stores/stores");
    const { createIntegrationClient } = await import(
      "@/modules/integrations/clients"
    );
    const { createIntegrationCredential } = await import(
      "@/modules/integrations/credentials"
    );
    const { createWebhookEndpoint } = await import("@/modules/outbox/webhooks");

    const unauth = await metricsRoute.GET(
      new Request("http://localhost:3000/api/v1/ops/metrics"),
    );
    expect(unauth.status).toBe(401);

    const viewer = await signUpAndGetCookie("VIEWER");
    const forbidden = await metricsRoute.GET(
      new Request("http://localhost:3000/api/v1/ops/metrics", {
        headers: { cookie: viewer.cookie },
      }),
    );
    expect(forbidden.status).toBe(403);

    const admin = await signUpAndGetCookie("ADMIN");
    const actor = {
      userId: admin.userId,
      requestId: `req-${suffix()}`,
      role: "ADMIN" as const,
    };

    const store = await createStore(actor, {
      name: `Ops Store ${suffix()}`,
      slug: `ops-store-${suffix()}`,
      settings: { reservationPolicyType: "MANUAL" },
    });
    const client = await createIntegrationClient(actor, {
      storeId: store.id,
      name: `Ops Client ${suffix()}`,
      erpKey: "grahok",
    });
    // Credential expiring in 2 hours triggers CREDENTIALS_EXPIRING_SOON warning.
    await createIntegrationCredential(actor, client.id, {
      scopes: ["catalog:read"],
      expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    });
    await createWebhookEndpoint(actor, client.id, {
      url: "https://erp.example.test/webhook",
      isActive: true,
    });

    const response = await metricsRoute.GET(
      new Request("http://localhost:3000/api/v1/ops/metrics", {
        headers: { cookie: admin.cookie },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");

    const body = (await response.json()) as {
      status: string;
      database: { reachable: boolean; queryLatencyMs: number };
      inventory: { activeStores: number };
      integrations: {
        activeClients: number;
        activeCredentials: number;
        expiringCredentials24h: number;
        activeWebhookEndpoints: number;
      };
      alerts: Array<{ code: string; severity: string }>;
    };

    expect(body.database.reachable).toBe(true);
    expect(body.inventory.activeStores).toBeGreaterThanOrEqual(1);
    expect(body.integrations.activeClients).toBeGreaterThanOrEqual(1);
    expect(body.integrations.activeCredentials).toBeGreaterThanOrEqual(1);
    expect(body.integrations.expiringCredentials24h).toBeGreaterThanOrEqual(1);
    expect(body.integrations.activeWebhookEndpoints).toBeGreaterThanOrEqual(1);
    expect(body.status).not.toBe("ok");
    expect(body.alerts.some((a) => a.code === "CREDENTIALS_EXPIRING_SOON")).toBe(
      true,
    );
  });

  it("enforces RBAC, filtering, and cursor pagination on GET /api/v1/ops/audit-logs", async () => {
    const auditRoute = await import("@/app/api/v1/ops/audit-logs/route");
    const { createStore, updateStore } = await import("@/modules/stores/stores");

    const unauth = await auditRoute.GET(
      new Request("http://localhost:3000/api/v1/ops/audit-logs"),
    );
    expect(unauth.status).toBe(401);

    const viewer = await signUpAndGetCookie("VIEWER");
    const forbidden = await auditRoute.GET(
      new Request("http://localhost:3000/api/v1/ops/audit-logs", {
        headers: { cookie: viewer.cookie },
      }),
    );
    expect(forbidden.status).toBe(403);

    const owner = await signUpAndGetCookie("OWNER");
    const reqId = `ops-audit-${suffix()}`;
    const actor = {
      userId: owner.userId,
      requestId: reqId,
      role: "OWNER" as const,
    };

    const store = await createStore(actor, {
      name: `Audit Store ${suffix()}`,
      slug: `audit-store-${suffix()}`,
      settings: { reservationPolicyType: "MANUAL" },
    });
    await updateStore(actor, store.id, { name: `Audit Store Renamed ${suffix()}` });

    const page1Res = await auditRoute.GET(
      new Request(
        `http://localhost:3000/api/v1/ops/audit-logs?entityType=store&entityId=${store.id}&limit=1`,
        { headers: { cookie: owner.cookie } },
      ),
    );
    expect(page1Res.status).toBe(200);
    expect(page1Res.headers.get("cache-control")).toBe("no-store");
    const page1 = (await page1Res.json()) as {
      data: Array<{ id: string; action: string; requestId: string | null }>;
      nextCursor: string | null;
    };
    expect(page1.data).toHaveLength(1);
    expect(page1.data[0]?.requestId).toBe(reqId);
    expect(page1.nextCursor).toBeTruthy();

    const page2Res = await auditRoute.GET(
      new Request(
        `http://localhost:3000/api/v1/ops/audit-logs?entityType=store&entityId=${store.id}&limit=1&cursor=${encodeURIComponent(page1.nextCursor!)}`,
        { headers: { cookie: owner.cookie } },
      ),
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as {
      data: Array<{ id: string; action: string }>;
      nextCursor: string | null;
    };
    expect(page2.data).toHaveLength(1);
    expect(page2.data[0]?.id).not.toBe(page1.data[0]?.id);

    const byReqIdRes = await auditRoute.GET(
      new Request(
        `http://localhost:3000/api/v1/ops/audit-logs?requestId=${encodeURIComponent(reqId)}&actorType=USER`,
        { headers: { cookie: owner.cookie } },
      ),
    );
    expect(byReqIdRes.status).toBe(200);
    const byReqId = (await byReqIdRes.json()) as {
      data: Array<{ id: string; entityId: string | null }>;
    };
    expect(byReqId.data.length).toBeGreaterThanOrEqual(2);
    expect(byReqId.data.every((row) => row.entityId === store.id)).toBe(true);
  });
});
