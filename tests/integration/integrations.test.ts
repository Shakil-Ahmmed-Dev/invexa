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
let adminId: string;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrateDatabase(database.url);
  sql = connect(database.url);

  process.env.DATABASE_URL = database.url;
  process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-value-32chars";
  process.env.CRON_SECRET = "integration-test-cron-secret";
  resetEnvCache();

  adminId = `user-${randomUUID()}`;
  await sql`
    insert into "user" (id, name, email, role)
    values (${adminId}, 'Admin', ${`${adminId}@example.test`}, 'ADMIN')
  `;
}, 180_000);

afterAll(async () => {
  await closeDb();
  await sql?.end({ timeout: 5 });
  await database?.stop();
});

const suffix = () => randomUUID().replace(/-/g, "").slice(0, 10);
const actor = () => ({
  userId: adminId,
  requestId: `req-${suffix()}`,
  role: "ADMIN" as const,
});

async function newVariant() {
  const { createUnit } = await import("@/modules/catalog/units");
  const { createProduct, createVariant, updateVariant } = await import(
    "@/modules/catalog/products"
  );
  const unit = await createUnit({
    code: `U_${suffix()}`.toUpperCase(),
    name: `Unit ${suffix()}`,
    dimension: "COUNT",
  });
  const product = await createProduct({
    name: `Product ${suffix()}`,
    slug: `product-${suffix()}`,
    measurementDimension: "COUNT",
    status: "ACTIVE",
  });
  const variant = await createVariant(product.id, {
    sku: `SKU-${suffix()}`,
    baseUnitCode: unit.code,
  });
  await updateVariant(variant.id, { status: "ACTIVE" });
  return variant.id;
}

async function newStore() {
  const { createStore } = await import("@/modules/stores/stores");
  return createStore(actor(), {
    name: `Store ${suffix()}`,
    slug: `store-${suffix()}`,
    settings: { reservationPolicyType: "MANUAL" },
  });
}

async function enableInStore(storeId: string, variantId: string, price = "25.00") {
  const { upsertStoreProduct } = await import("@/modules/catalog/store-products");
  return upsertStoreProduct(storeId, variantId, { enabled: true, price });
}

async function openStock(variantId: string, quantity: string) {
  const { postStockAdjustment } = await import("@/modules/inventory/stock");
  return postStockAdjustment(actor(), {
    variantId,
    movementType: "OPENING",
    quantityDelta: quantity,
  });
}

describe("integration clients & credentials lifecycle", () => {
  it("enforces 1:1 store clients, archived store guard, and archival credential revocation", async () => {
    const {
      createIntegrationClient,
      getIntegrationClient,
      listIntegrationClients,
      updateIntegrationClient,
    } = await import("@/modules/integrations/clients");
    const {
      authenticateApiKey,
      createIntegrationCredential,
      listIntegrationCredentials,
    } = await import("@/modules/integrations/credentials");
    const { updateStore } = await import("@/modules/stores/stores");

    const store = await newStore();
    const archivedStore = await newStore();
    await updateStore(actor(), archivedStore.id, { status: "ARCHIVED" });

    await expect(
      createIntegrationClient(actor(), {
        storeId: archivedStore.id,
        name: "Archived Store ERP",
        erpKey: "grahok",
      }),
    ).rejects.toMatchObject({ status: 409, code: "STORE_ARCHIVED" });

    const client = await createIntegrationClient(actor(), {
      storeId: store.id,
      name: "Grahok Storefront",
      erpKey: "grahok",
    });
    expect(client.status).toBe("ACTIVE");
    expect(client.credentials).toEqual([]);

    // 1:1 store uniqueness
    await expect(
      createIntegrationClient(actor(), {
        storeId: store.id,
        name: "Duplicate ERP",
        erpKey: "pushtidhara",
      }),
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });

    const issued = await createIntegrationCredential(actor(), client.id, {
      scopes: ["reservations:write", "catalog:read", "catalog:read"],
    });
    expect(issued.credential.scopes).toEqual([
      "catalog:read",
      "reservations:write",
    ]);
    expect(issued.apiKey.startsWith(`${issued.credential.keyPrefix}.`)).toBe(
      true,
    );

    const listed = await listIntegrationClients({
      limit: 25,
      storeId: store.id,
    });
    expect(listed.data.map((c) => c.id)).toEqual([client.id]);

    const detail = await getIntegrationClient(client.id);
    expect(detail.credentials).toHaveLength(1);
    expect(JSON.stringify(detail)).not.toContain(issued.apiKey);

    // Archive client -> revokes active credentials
    const archived = await updateIntegrationClient(actor(), client.id, {
      status: "ARCHIVED",
    });
    expect(archived.status).toBe("ARCHIVED");
    expect(archived.archivedAt).not.toBeNull();
    expect(archived.credentials[0]?.revokedAt).not.toBeNull();

    await expect(
      updateIntegrationClient(actor(), client.id, { name: "Blocked Rename" }),
    ).rejects.toMatchObject({
      status: 409,
      code: "INTEGRATION_CLIENT_ARCHIVED",
    });

    await expect(authenticateApiKey(issued.apiKey)).rejects.toMatchObject({
      status: 401,
      code: "CREDENTIAL_REVOKED",
    });

    const activeCreds = await listIntegrationCredentials(client.id);
    expect(activeCreds.data).toHaveLength(0);
    const allCreds = await listIntegrationCredentials(client.id, {
      includeRevoked: true,
    });
    expect(allCreds.data).toHaveLength(1);

    // Audit log contains no secrets
    const auditRows = await sql<{ after: unknown }[]>`
      select after from audit_log
      where entity_id = ${issued.credential.id}
    `;
    expect(auditRows.length).toBeGreaterThan(0);
    expect(JSON.stringify(auditRows)).not.toContain(issued.apiKey);
  });

  it("rotates credentials immediately or with grace window, and handles revoke/expiry", async () => {
    const { createIntegrationClient } = await import(
      "@/modules/integrations/clients"
    );
    const {
      authenticateApiKey,
      createIntegrationCredential,
      revokeIntegrationCredential,
      rotateIntegrationCredential,
    } = await import("@/modules/integrations/credentials");

    const store = await newStore();
    const client = await createIntegrationClient(actor(), {
      storeId: store.id,
      name: "Pushtidhara ERP",
      erpKey: "pushtidhara",
    });

    const cred1 = await createIntegrationCredential(actor(), client.id, {
      scopes: ["inventory:read", "reservations:read"],
    });

    // Rotate with grace period
    const rot1 = await rotateIntegrationCredential(
      actor(),
      client.id,
      cred1.credential.id,
      { gracePeriodSeconds: 120 },
    );
    expect(rot1.credential.scopes).toEqual([
      "inventory:read",
      "reservations:read",
    ]);
    expect(rot1.previousCredential.revokedAt).toBeNull();
    expect(rot1.previousCredential.expiresAt).not.toBeNull();

    // Old key still works during grace window
    const authOld = await authenticateApiKey(cred1.apiKey);
    expect(authOld.credential.id).toBe(cred1.credential.id);
    expect(authOld.credential.lastUsedAt).not.toBeNull();

    // Expire old key -> 401 CREDENTIAL_EXPIRED and cannot rotate
    await sql`
      update integration_credentials
      set expires_at = now() - interval '1 minute'
      where id = ${cred1.credential.id}
    `;
    await expect(authenticateApiKey(cred1.apiKey)).rejects.toMatchObject({
      status: 401,
      code: "CREDENTIAL_EXPIRED",
    });
    await expect(
      rotateIntegrationCredential(actor(), client.id, cred1.credential.id, {
        gracePeriodSeconds: 0,
      }),
    ).rejects.toMatchObject({ status: 409, code: "CREDENTIAL_EXPIRED" });

    // Immediate rotation (gracePeriodSeconds = 0)
    const rot2 = await rotateIntegrationCredential(
      actor(),
      client.id,
      rot1.credential.id,
      { scopes: ["reservations:write"], gracePeriodSeconds: 0 },
    );
    expect(rot2.previousCredential.revokedAt).not.toBeNull();
    await expect(authenticateApiKey(rot1.apiKey)).rejects.toMatchObject({
      status: 401,
      code: "CREDENTIAL_REVOKED",
    });
    await expect(
      rotateIntegrationCredential(actor(), client.id, rot1.credential.id, {
        gracePeriodSeconds: 0,
      }),
    ).rejects.toMatchObject({ status: 409, code: "CREDENTIAL_REVOKED" });

    // Revoke rot2
    const revoked = await revokeIntegrationCredential(
      actor(),
      client.id,
      rot2.credential.id,
    );
    expect(revoked.revokedAt).not.toBeNull();
    await expect(authenticateApiKey(rot2.apiKey)).rejects.toMatchObject({
      status: 401,
      code: "CREDENTIAL_REVOKED",
    });
  });
});

describe("integration runtime routes, scopes, store isolation, rate limits & idempotency", () => {
  it("enforces scopes, derives store from credential, and executes reservations end-to-end", async () => {
    const { createIntegrationClient, updateIntegrationClient } = await import(
      "@/modules/integrations/clients"
    );
    const { createIntegrationCredential } = await import(
      "@/modules/integrations/credentials"
    );
    const { updateStore } = await import("@/modules/stores/stores");

    const meRoute = await import("@/app/api/v1/integration/me/route");
    const productsRoute = await import(
      "@/app/api/v1/integration/products/route"
    );
    const productDetailRoute = await import(
      "@/app/api/v1/integration/products/[variantId]/route"
    );
    const availabilityRoute = await import(
      "@/app/api/v1/integration/availability/route"
    );
    const reservationsRoute = await import(
      "@/app/api/v1/integration/reservations/route"
    );
    const reservationDetailRoute = await import(
      "@/app/api/v1/integration/reservations/[reservationId]/route"
    );
    const fulfillRoute = await import(
      "@/app/api/v1/integration/reservations/[reservationId]/fulfill/route"
    );
    const cancelRoute = await import(
      "@/app/api/v1/integration/reservations/[reservationId]/cancel/route"
    );

    const storeA = await newStore();
    const storeB = await newStore();
    const variantA = await newVariant();
    const variantB = await newVariant();
    await enableInStore(storeA.id, variantA, "50.00");
    await enableInStore(storeB.id, variantB, "75.00");
    await openStock(variantA, "10.000");
    await openStock(variantB, "10.000");

    const clientA = await createIntegrationClient(actor(), {
      storeId: storeA.id,
      name: "Store A ERP",
      erpKey: "grahok",
    });
    const clientB = await createIntegrationClient(actor(), {
      storeId: storeB.id,
      name: "Store B ERP",
      erpKey: "pushtidhara",
    });

    const readOnlyCredA = await createIntegrationCredential(actor(), clientA.id, {
      scopes: ["catalog:read", "inventory:read"],
    });
    const fullCredA = await createIntegrationCredential(actor(), clientA.id, {
      scopes: [
        "catalog:read",
        "inventory:read",
        "reservations:read",
        "reservations:write",
      ],
    });
    const fullCredB = await createIntegrationCredential(actor(), clientB.id, {
      scopes: ["reservations:read", "reservations:write"],
    });

    // Missing API key -> 401
    const unauthRes = await meRoute.GET(
      new Request("https://invexa.test/api/v1/integration/me"),
    );
    expect(unauthRes.status).toBe(401);

    // /integration/me with Bearer
    const meRes = await meRoute.GET(
      new Request("https://invexa.test/api/v1/integration/me", {
        headers: { authorization: `Bearer ${readOnlyCredA.apiKey}` },
      }),
    );
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as {
      store: { id: string };
      client: { id: string };
      credential: { id: string };
    };
    expect(meJson.store.id).toBe(storeA.id);
    expect(meJson.client.id).toBe(clientA.id);

    // Scope enforcement: readOnlyCredA lacks reservations:write -> 403 INSUFFICIENT_SCOPE
    const forbiddenWrite = await reservationsRoute.POST(
      new Request("https://invexa.test/api/v1/integration/reservations", {
        method: "POST",
        headers: {
          "x-api-key": readOnlyCredA.apiKey,
          "idempotency-key": "idem-forbidden",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          externalOrderId: "ORD-NOPE",
          items: [{ variantId: variantA, quantity: "1.000" }],
        }),
      }),
    );
    expect(forbiddenWrite.status).toBe(403);
    expect(((await forbiddenWrite.json()) as { code: string }).code).toBe(
      "INSUFFICIENT_SCOPE",
    );

    // Store-scoped products & availability
    const prodListRes = await productsRoute.GET(
      new Request("https://invexa.test/api/v1/integration/products", {
        headers: { "x-api-key": readOnlyCredA.apiKey },
      }),
    );
    expect(prodListRes.status).toBe(200);
    const prodList = (await prodListRes.json()) as {
      data: Array<{ variantId: string; price: string | null }>;
    };
    expect(prodList.data.map((p) => p.variantId)).toEqual([variantA]);

    const prodDetailRes = await productDetailRoute.GET(
      new Request(
        `https://invexa.test/api/v1/integration/products/${variantA}`,
        { headers: { "x-api-key": readOnlyCredA.apiKey } },
      ),
      { params: Promise.resolve({ variantId: variantA }) },
    );
    expect(prodDetailRes.status).toBe(200);

    const availRes = await availabilityRoute.GET(
      new Request(
        `https://invexa.test/api/v1/integration/availability?variantIds=${variantA}`,
        { headers: { "x-api-key": readOnlyCredA.apiKey } },
      ),
    );
    expect(availRes.status).toBe(200);
    const availJson = (await availRes.json()) as {
      storeId: string;
      data: Array<{ available: string }>;
    };
    expect(availJson.storeId).toBe(storeA.id);
    expect(availJson.data[0]?.available).toBe("10.000");

    // Missing Idempotency-Key -> 400 IDEMPOTENCY_KEY_REQUIRED
    const missingIdemRes = await reservationsRoute.POST(
      new Request("https://invexa.test/api/v1/integration/reservations", {
        method: "POST",
        headers: {
          "x-api-key": fullCredA.apiKey,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          externalOrderId: "ORD-A-1",
          items: [{ variantId: variantA, quantity: "4.000" }],
        }),
      }),
    );
    expect(missingIdemRes.status).toBe(400);
    expect(((await missingIdemRes.json()) as { code: string }).code).toBe(
      "IDEMPOTENCY_KEY_REQUIRED",
    );

    // Create reservation via integration route -> 201
    const createBody = JSON.stringify({
      externalOrderId: "ORD-A-1",
      items: [{ variantId: variantA, quantity: "4.000" }],
    });
    const createRes = await reservationsRoute.POST(
      new Request("https://invexa.test/api/v1/integration/reservations", {
        method: "POST",
        headers: {
          "x-api-key": fullCredA.apiKey,
          "idempotency-key": "idem-create-1",
          "content-type": "application/json",
        },
        body: createBody,
      }),
    );
    expect(createRes.status).toBe(201);
    const createdReservation = (await createRes.json()) as {
      id: string;
      storeId: string;
      status: string;
    };
    expect(createdReservation.storeId).toBe(storeA.id);

    // Replay with same key & body -> 201 + Idempotency-Replayed: true
    const replayRes = await reservationsRoute.POST(
      new Request("https://invexa.test/api/v1/integration/reservations", {
        method: "POST",
        headers: {
          "x-api-key": fullCredA.apiKey,
          "idempotency-key": "idem-create-1",
          "content-type": "application/json",
        },
        body: createBody,
      }),
    );
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers.get("idempotency-replayed")).toBe("true");
    expect((await replayRes.json()) as { id: string }).toMatchObject({
      id: createdReservation.id,
    });

    // Same key with different body -> 422 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY
    const diffBodyRes = await reservationsRoute.POST(
      new Request("https://invexa.test/api/v1/integration/reservations", {
        method: "POST",
        headers: {
          "x-api-key": fullCredA.apiKey,
          "idempotency-key": "idem-create-1",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          externalOrderId: "ORD-A-1",
          items: [{ variantId: variantA, quantity: "5.000" }],
        }),
      }),
    );
    expect(diffBodyRes.status).toBe(422);
    expect(((await diffBodyRes.json()) as { code: string }).code).toBe(
      "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY",
    );

    // Verify INTEGRATION actor recorded in audit_log
    const [resAudit] = await sql<{ actor_type: string; actor_id: string }[]>`
      select actor_type, actor_id from audit_log
      where entity_type = 'reservation' and entity_id = ${createdReservation.id}
      order by created_at desc
      limit 1
    `;
    expect(resAudit).toEqual({
      actor_type: "INTEGRATION",
      actor_id: fullCredA.credential.id,
    });

    // Store isolation: Store B credential cannot see Store A's reservation
    const crossGet = await reservationDetailRoute.GET(
      new Request(
        `https://invexa.test/api/v1/integration/reservations/${createdReservation.id}`,
        { headers: { "x-api-key": fullCredB.apiKey } },
      ),
      { params: Promise.resolve({ reservationId: createdReservation.id }) },
    );
    expect(crossGet.status).toBe(404);

    // Store B credential CAN use the exact same idempotency-key independently
    const createBRes = await reservationsRoute.POST(
      new Request("https://invexa.test/api/v1/integration/reservations", {
        method: "POST",
        headers: {
          "x-api-key": fullCredB.apiKey,
          "idempotency-key": "idem-create-1",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          externalOrderId: "ORD-B-1",
          items: [{ variantId: variantB, quantity: "2.000" }],
        }),
      }),
    );
    expect(createBRes.status).toBe(201);

    // Fulfill 1.500 and cancel remaining
    const fulfillRes = await fulfillRoute.POST(
      new Request(
        `https://invexa.test/api/v1/integration/reservations/${createdReservation.id}/fulfill`,
        {
          method: "POST",
          headers: {
            "x-api-key": fullCredA.apiKey,
            "idempotency-key": "idem-fulfill-1",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            externalReference: "FUL-A-1",
            items: [{ variantId: variantA, quantity: "1.500" }],
          }),
        },
      ),
      { params: Promise.resolve({ reservationId: createdReservation.id }) },
    );
    expect(fulfillRes.status).toBe(201);

    const cancelRes = await cancelRoute.POST(
      new Request(
        `https://invexa.test/api/v1/integration/reservations/${createdReservation.id}/cancel`,
        {
          method: "POST",
          headers: {
            "x-api-key": fullCredA.apiKey,
            "idempotency-key": "idem-cancel-1",
          },
        },
      ),
      { params: Promise.resolve({ reservationId: createdReservation.id }) },
    );
    expect(cancelRes.status).toBe(200);
    expect(((await cancelRes.json()) as { status: string }).status).toBe(
      "CANCELLED",
    );

    // List reservations
    const listRes = await reservationsRoute.GET(
      new Request("https://invexa.test/api/v1/integration/reservations", {
        headers: { "x-api-key": fullCredA.apiKey },
      }),
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { data: Array<{ id: string }> };
    expect(listJson.data.map((r) => r.id)).toEqual([createdReservation.id]);

    // Inactive client -> 403 INTEGRATION_CLIENT_INACTIVE
    await updateIntegrationClient(actor(), clientA.id, { status: "REVOKED" });
    const inactiveRes = await meRoute.GET(
      new Request("https://invexa.test/api/v1/integration/me", {
        headers: { "x-api-key": fullCredA.apiKey },
      }),
    );
    expect(inactiveRes.status).toBe(403);
    expect(((await inactiveRes.json()) as { code: string }).code).toBe(
      "INTEGRATION_CLIENT_INACTIVE",
    );

    // Reactivate clientA, archive storeA -> read succeeds, write returns 409 STORE_ARCHIVED
    await updateIntegrationClient(actor(), clientA.id, { status: "ACTIVE" });
    await updateStore(actor(), storeA.id, { status: "ARCHIVED" });
    const readArchivedStore = await availabilityRoute.GET(
      new Request(
        `https://invexa.test/api/v1/integration/availability?variantIds=${variantA}`,
        { headers: { "x-api-key": fullCredA.apiKey } },
      ),
    );
    expect(readArchivedStore.status).toBe(200);

    const writeArchivedStore = await reservationsRoute.POST(
      new Request("https://invexa.test/api/v1/integration/reservations", {
        method: "POST",
        headers: {
          "x-api-key": fullCredA.apiKey,
          "idempotency-key": "idem-archived",
          "content-type": "application/json",
        },
        body: createBody,
      }),
    );
    expect(writeArchivedStore.status).toBe(409);
    expect(((await writeArchivedStore.json()) as { code: string }).code).toBe(
      "STORE_ARCHIVED",
    );
  });
});

describe("rate limiting & idempotency edge cases + cleanup tick", () => {
  it("enforces fixed-window limits with Retry-After and isolates buckets/identities", async () => {
    const { enforceRateLimit } = await import("@/server/rate-limit");
    const tickRoute = await import("@/app/api/internal/tick/route");

    const now = new Date("2026-12-10T02:15:30.000Z");
    const credId1 = randomUUID();
    const credId2 = randomUUID();

    const r1 = await enforceRateLimit({
      identityType: "INTEGRATION_CREDENTIAL",
      identityId: credId1,
      bucket: "integration_stock",
      limitOverride: 2,
      now,
    });
    expect(r1.remaining).toBe(1);

    const r2 = await enforceRateLimit({
      identityType: "INTEGRATION_CREDENTIAL",
      identityId: credId1,
      bucket: "integration_stock",
      limitOverride: 2,
      now,
    });
    expect(r2.remaining).toBe(0);

    await expect(
      enforceRateLimit({
        identityType: "INTEGRATION_CREDENTIAL",
        identityId: credId1,
        bucket: "integration_stock",
        limitOverride: 2,
        now,
      }),
    ).rejects.toMatchObject({
      status: 429,
      code: "RATE_LIMIT_EXCEEDED",
      headers: {
        "retry-after": "30",
        "x-ratelimit-limit": "2",
        "x-ratelimit-remaining": "0",
      },
    });

    // Different bucket is isolated
    const otherBucket = await enforceRateLimit({
      identityType: "INTEGRATION_CREDENTIAL",
      identityId: credId1,
      bucket: "integration_general",
      limitOverride: 2,
      now,
    });
    expect(otherBucket.count).toBe(1);

    // Different identity is isolated
    const otherIdentity = await enforceRateLimit({
      identityType: "INTEGRATION_CREDENTIAL",
      identityId: credId2,
      bucket: "integration_stock",
      limitOverride: 2,
      now,
    });
    expect(otherIdentity.count).toBe(1);

    // Stale rate limit window cleanup via tick
    await sql`
      insert into rate_limit_counters (identity_type, identity_id, bucket, window_start, count)
      values ('USER', ${`stale-${suffix()}`}, 'dashboard', now() - interval '2 days', 10)
    `;
    const tickRes = await tickRoute.POST(
      new Request("https://invexa.test/api/internal/tick", {
        method: "POST",
        headers: {
          authorization: `Bearer ${process.env.CRON_SECRET}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ categories: ["cleanup"] }),
      }),
    );
    expect(tickRes.status).toBe(200);
    const tickJson = (await tickRes.json()) as { processed: number };
    expect(tickJson.processed).toBeGreaterThanOrEqual(1);
  });

  it("handles in-progress conflicts, error cleanup, and expired key replacement", async () => {
    const { createIntegrationClient } = await import(
      "@/modules/integrations/clients"
    );
    const { createIntegrationCredential } = await import(
      "@/modules/integrations/credentials"
    );
    const { withIdempotency } = await import("@/server/idempotency");

    const store = await newStore();
    const client = await createIntegrationClient(actor(), {
      storeId: store.id,
      name: "Idem ERP",
      erpKey: "grahok",
    });
    const cred = await createIntegrationCredential(actor(), client.id, {
      scopes: ["reservations:write"],
    });

    // Error inside handler removes IN_PROGRESS row so retry can proceed
    await expect(
      withIdempotency(
        new Request("https://invexa.test/api/v1/integration/reservations", {
          method: "POST",
          headers: { "idempotency-key": "retry-after-err" },
          body: '{"ok":true}',
        }),
        { credentialId: cred.credential.id, requestId: "req-1" },
        async () => {
          throw new Error("boom");
        },
      ),
    ).rejects.toThrow("boom");

    const retried = await withIdempotency(
      new Request("https://invexa.test/api/v1/integration/reservations", {
        method: "POST",
        headers: { "idempotency-key": "retry-after-err" },
        body: '{"ok":true}',
      }),
      { credentialId: cred.credential.id, requestId: "req-2" },
      async () => ({ status: 201, body: { saved: true } }),
    );
    expect(retried.status).toBe(201);
    expect(retried.headers.get("idempotency-replayed")).toBeNull();

    // Concurrent IN_PROGRESS check
    let releaseHandler!: () => void;
    let inFlightPromise!: Promise<Response>;
    const handlerStarted = new Promise<void>((resolve) => {
      inFlightPromise = withIdempotency(
        new Request("https://invexa.test/api/v1/integration/reservations", {
          method: "POST",
          headers: { "idempotency-key": "inflight-key" },
          body: '{"step":1}',
        }),
        { credentialId: cred.credential.id, requestId: "req-inflight-1" },
        async () => {
          resolve();
          await new Promise<void>((done) => {
            releaseHandler = done;
          });
          return { status: 201, body: { done: true } };
        },
      );
    });

    await handlerStarted;
    await expect(
      withIdempotency(
        new Request("https://invexa.test/api/v1/integration/reservations", {
          method: "POST",
          headers: { "idempotency-key": "inflight-key" },
          body: '{"step":1}',
        }),
        { credentialId: cred.credential.id, requestId: "req-inflight-2" },
        async () => ({ status: 201, body: { done: true } }),
      ),
    ).rejects.toMatchObject({ status: 409, code: "IDEMPOTENCY_IN_PROGRESS" });
    releaseHandler();
    await inFlightPromise;

    // Expired key is lazily replaced even with a new body
    await sql`
      update idempotency_keys
      set expires_at = now() - interval '1 minute'
      where credential_id = ${cred.credential.id}
        and idempotency_key = 'retry-after-err'
    `;
    const reusedExpired = await withIdempotency(
      new Request("https://invexa.test/api/v1/integration/reservations", {
        method: "POST",
        headers: { "idempotency-key": "retry-after-err" },
        body: '{"ok":false}',
      }),
      { credentialId: cred.credential.id, requestId: "req-3" },
      async () => ({ status: 201, body: { replaced: true } }),
    );
    expect(reusedExpired.status).toBe(201);
    expect((await reusedExpired.json()) as { replaced: boolean }).toEqual({
      replaced: true,
    });
  });
});
