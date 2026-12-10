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
  const email = `erp-${role.toLowerCase()}-${suffix()}@example.test`;
  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: `ERP ${role}`,
        email,
        password: "Password123!",
      }),
    }),
  );
  expect(res.status).toBe(200);
  const setCookie = res.headers.get("set-cookie");
  if (!setCookie) throw new Error("Expected set-cookie header from sign-up");
  const cookie = setCookie.split(";")[0] ?? "";
  const [userRow] = await sql<{ id: string }[]>`
    update "user"
    set "role" = ${role}, "email_verified" = true
    where "email" = ${email}
    returning "id"
  `;
  if (!userRow) throw new Error("Expected created user row");
  return { userId: userRow.id, cookie };
}

async function createTestVariant() {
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

async function createTestStoreAndClient(
  adminId: string,
  erpKey = "grahok",
) {
  const { createStore } = await import("@/modules/stores/stores");
  const { createIntegrationClient } = await import(
    "@/modules/integrations/clients"
  );
  const actor = {
    userId: adminId,
    requestId: `req-${suffix()}`,
    role: "ADMIN" as const,
  };
  const store = await createStore(actor, {
    name: `Store ${suffix()}`,
    slug: `store-${suffix()}`,
    settings: { currencyCode: "BDT", reservationPolicyType: "MANUAL" },
  });
  const client = await createIntegrationClient(actor, {
    storeId: store.id,
    name: `Client ${suffix()}`,
    erpKey,
  });
  return { store, client };
}

describe("Phase 9 ERP adapters & product mappings", () => {
  it("serves admin ERP adapter list, detail, 404, and payload preview", async () => {
    const adaptersRoute = await import("@/app/api/v1/integrations/adapters/route");
    const adapterDetailRoute = await import(
      "@/app/api/v1/integrations/adapters/[erpKey]/route"
    );
    const adapterPreviewRoute = await import(
      "@/app/api/v1/integrations/adapters/[erpKey]/preview/route"
    );

    const viewer = await signUpAndGetCookie("VIEWER");
    const forbidden = await adaptersRoute.GET(
      new Request("http://localhost:3000/api/v1/integrations/adapters", {
        headers: { cookie: viewer.cookie },
      }),
    );
    expect(forbidden.status).toBe(403);

    const admin = await signUpAndGetCookie("ADMIN");
    const listRes = await adaptersRoute.GET(
      new Request("http://localhost:3000/api/v1/integrations/adapters", {
        headers: { cookie: admin.cookie },
      }),
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      data: Array<{ erpKey: string; defaultCurrency: string }>;
    };
    expect(listBody.data.map((a) => a.erpKey)).toEqual(["grahok", "pustidhara"]);

    const aliasRes = await adapterDetailRoute.GET(
      new Request("http://localhost:3000/api/v1/integrations/adapters/pushtidhara", {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ erpKey: "pushtidhara" }) },
    );
    expect(aliasRes.status).toBe(200);
    expect((await aliasRes.json()) as { erpKey: string }).toMatchObject({
      erpKey: "pustidhara",
      defaultCurrency: "BDT",
    });

    const missingRes = await adapterDetailRoute.GET(
      new Request("http://localhost:3000/api/v1/integrations/adapters/missing", {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ erpKey: "missing" }) },
    );
    expect(missingRes.status).toBe(404);
    expect((await missingRes.json()) as { code: string }).toMatchObject({
      code: "ERP_ADAPTER_NOT_FOUND",
    });

    const previewRes = await adapterPreviewRoute.POST(
      new Request("http://localhost:3000/api/v1/integrations/adapters/grahok/preview", {
        method: "POST",
        headers: {
          cookie: admin.cookie,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          kind: "order",
          payload: {
            _id: "65f1a2b3c4d5e6f7a8b9c0e0",
            orderStatus: "Delivered",
            products: [{ product: "65f1a2b3c4d5e6f7a8b9c0d1", quantity: 3 }],
          },
        }),
      }),
      { params: Promise.resolve({ erpKey: "grahok" }) },
    );
    expect(previewRes.status).toBe(200);
    expect(await previewRes.json()).toMatchObject({
      erpKey: "grahok",
      kind: "order",
      valid: true,
      normalized: {
        externalOrderId: "65f1a2b3c4d5e6f7a8b9c0e0",
        action: "FULFILL",
        items: [{ externalProductId: "65f1a2b3c4d5e6f7a8b9c0d1", quantity: "3.000" }],
      },
    });
  });

  it("supports admin mapping CRUD, bulk upsert, audit logs, and archived client guard", async () => {
    const mappingsRoute = await import(
      "@/app/api/v1/integrations/clients/[clientId]/mappings/route"
    );
    const mappingDetailRoute = await import(
      "@/app/api/v1/integrations/clients/[clientId]/mappings/[mappingId]/route"
    );
    const { updateIntegrationClient } = await import(
      "@/modules/integrations/clients"
    );

    const admin = await signUpAndGetCookie("ADMIN");
    const { client } = await createTestStoreAndClient(admin.userId, "grahok");
    const variant1 = await createTestVariant();
    const variant2 = await createTestVariant();
    const variant3 = await createTestVariant();

    // Create mapping
    const createRes = await mappingsRoute.POST(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/mappings`,
        {
          method: "POST",
          headers: { cookie: admin.cookie, "content-type": "application/json" },
          body: JSON.stringify({
            externalProductId: "mongo-prod-1",
            variantId: variant1,
            mappingSource: "GRAHOK_IMPORT",
          }),
        },
      ),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      externalProductId: string;
      status: string;
    };
    expect(created.externalProductId).toBe("mongo-prod-1");
    expect(created.status).toBe("ACTIVE");

    // Duplicate (clientId, externalProductId) -> 409 CONFLICT
    const dupRes = await mappingsRoute.POST(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/mappings`,
        {
          method: "POST",
          headers: { cookie: admin.cookie, "content-type": "application/json" },
          body: JSON.stringify({
            externalProductId: "mongo-prod-1",
            variantId: variant2,
          }),
        },
      ),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(dupRes.status).toBe(409);
    expect(await dupRes.json()).toMatchObject({ code: "CONFLICT" });

    // Missing variant -> 404
    const missingVariantRes = await mappingsRoute.POST(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/mappings`,
        {
          method: "POST",
          headers: { cookie: admin.cookie, "content-type": "application/json" },
          body: JSON.stringify({
            externalProductId: "mongo-prod-missing",
            variantId: randomUUID(),
          }),
        },
      ),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(missingVariantRes.status).toBe(404);

    // Bulk upsert: updates mongo-prod-1 and creates mongo-prod-2
    const bulkRes = await mappingsRoute.PUT(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/mappings`,
        {
          method: "PUT",
          headers: { cookie: admin.cookie, "content-type": "application/json" },
          body: JSON.stringify({
            items: [
              {
                externalProductId: "mongo-prod-1",
                variantId: variant2,
                mappingSource: "BULK_SYNC",
              },
              {
                externalProductId: "mongo-prod-2",
                variantId: variant3,
                externalSku: "EXT-2",
                mappingSource: "BULK_SYNC",
              },
            ],
          }),
        },
      ),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(bulkRes.status).toBe(200);
    const bulkBody = (await bulkRes.json()) as {
      created: number;
      updated: number;
      data: Array<{ id: string; externalProductId: string; variantId: string }>;
    };
    expect(bulkBody.created).toBe(1);
    expect(bulkBody.updated).toBe(1);
    expect(bulkBody.data).toHaveLength(2);

    // List with cursor pagination (limit=1)
    const page1Res = await mappingsRoute.GET(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/mappings?limit=1`,
        { headers: { cookie: admin.cookie } },
      ),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      data: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(page1.data).toHaveLength(1);
    expect(page1.nextCursor).not.toBeNull();

    const page2Res = await mappingsRoute.GET(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/mappings?limit=1&cursor=${encodeURIComponent(page1.nextCursor!)}`,
        { headers: { cookie: admin.cookie } },
      ),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    const page2 = (await page2Res.json()) as {
      data: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(page2.data).toHaveLength(1);
    expect(page2.data[0]!.id).not.toBe(page1.data[0]!.id);

    // Get, Patch, and Soft-Archive Delete
    const getRes = await mappingDetailRoute.GET(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/mappings/${created.id}`,
        { headers: { cookie: admin.cookie } },
      ),
      { params: Promise.resolve({ clientId: client.id, mappingId: created.id }) },
    );
    expect(getRes.status).toBe(200);
    expect((await getRes.json()) as { variantId: string }).toMatchObject({
      variantId: variant2,
    });

    const patchRes = await mappingDetailRoute.PATCH(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/mappings/${created.id}`,
        {
          method: "PATCH",
          headers: { cookie: admin.cookie, "content-type": "application/json" },
          body: JSON.stringify({ status: "IGNORED" }),
        },
      ),
      { params: Promise.resolve({ clientId: client.id, mappingId: created.id }) },
    );
    expect(patchRes.status).toBe(200);
    expect(await patchRes.json()).toMatchObject({ status: "IGNORED" });

    const delRes = await mappingDetailRoute.DELETE(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/mappings/${created.id}`,
        { method: "DELETE", headers: { cookie: admin.cookie } },
      ),
      { params: Promise.resolve({ clientId: client.id, mappingId: created.id }) },
    );
    expect(delRes.status).toBe(204);

    const afterDel = await mappingDetailRoute.GET(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/mappings/${created.id}`,
        { headers: { cookie: admin.cookie } },
      ),
      { params: Promise.resolve({ clientId: client.id, mappingId: created.id }) },
    );
    expect(await afterDel.json()).toMatchObject({ status: "ARCHIVED" });

    // Audit log check
    const auditRows = await sql<{ action: string }[]>`
      select action
      from audit_log
      where entity_id in (${created.id}, ${client.id})
        and action like 'erp_product_mapping.%'
    `;
    const actions = auditRows.map((r) => r.action);
    expect(actions).toContain("erp_product_mapping.created");
    expect(actions).toContain("erp_product_mapping.bulk_upserted");
    expect(actions).toContain("erp_product_mapping.updated");
    expect(actions).toContain("erp_product_mapping.archived");

    // Archived client rejects mapping writes
    await updateIntegrationClient(
      { userId: admin.userId, requestId: `req-${suffix()}` },
      client.id,
      { status: "ARCHIVED" },
    );
    const blockedRes = await mappingsRoute.POST(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/mappings`,
        {
          method: "POST",
          headers: { cookie: admin.cookie, "content-type": "application/json" },
          body: JSON.stringify({
            externalProductId: "mongo-prod-after-archive",
            variantId: variant1,
          }),
        },
      ),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(blockedRes.status).toBe(409);
    expect(await blockedRes.json()).toMatchObject({
      code: "INTEGRATION_CLIENT_ARCHIVED",
    });
  });

  it("enforces catalog:read scope, client isolation, and active-only resolution on /api/v1/integration/mappings", async () => {
    const machineListRoute = await import("@/app/api/v1/integration/mappings/route");
    const machineResolveRoute = await import(
      "@/app/api/v1/integration/mappings/resolve/route"
    );
    const { createIntegrationCredential } = await import(
      "@/modules/integrations/credentials"
    );
    const { createProductMapping } = await import("@/modules/erp/mappings");

    const admin = await signUpAndGetCookie("ADMIN");
    const actor = { userId: admin.userId, requestId: `req-${suffix()}` };

    const { client: clientA } = await createTestStoreAndClient(admin.userId, "grahok");
    const { client: clientB } = await createTestStoreAndClient(
      admin.userId,
      "pustidhara",
    );

    const variantA = await createTestVariant();
    const variantB = await createTestVariant();

    await createProductMapping(actor, clientA.id, {
      externalProductId: "grahok-active",
      variantId: variantA,
      mappingSource: "MANUAL",
      status: "ACTIVE",
    });
    await createProductMapping(actor, clientA.id, {
      externalProductId: "grahok-ignored",
      variantId: variantA,
      mappingSource: "MANUAL",
      status: "IGNORED",
    });
    await createProductMapping(actor, clientB.id, {
      externalProductId: "pusti-only",
      variantId: variantB,
      mappingSource: "MANUAL",
      status: "ACTIVE",
    });

    const noCatalogScopeCred = await createIntegrationCredential(actor, clientA.id, {
      scopes: ["inventory:read"],
    });
    const catalogCredA = await createIntegrationCredential(actor, clientA.id, {
      scopes: ["catalog:read"],
    });

    const forbidden = await machineListRoute.GET(
      new Request("http://localhost:3000/api/v1/integration/mappings", {
        headers: { "x-api-key": noCatalogScopeCred.apiKey },
      }),
    );
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toMatchObject({ code: "INSUFFICIENT_SCOPE" });

    const listRes = await machineListRoute.GET(
      new Request("http://localhost:3000/api/v1/integration/mappings", {
        headers: { "x-api-key": catalogCredA.apiKey },
      }),
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      data: Array<{ externalProductId: string }>;
    };
    expect(listBody.data.map((m) => m.externalProductId).sort()).toEqual([
      "grahok-active",
      "grahok-ignored",
    ]);

    const resolveRes = await machineResolveRoute.POST(
      new Request("http://localhost:3000/api/v1/integration/mappings/resolve", {
        method: "POST",
        headers: {
          "x-api-key": catalogCredA.apiKey,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          externalProductIds: [
            "grahok-active",
            "grahok-ignored",
            "pusti-only",
            "does-not-exist",
          ],
        }),
      }),
    );
    expect(resolveRes.status).toBe(200);
    const resolveBody = (await resolveRes.json()) as {
      data: Array<{ externalProductId: string; variantId: string }>;
      unmappedExternalProductIds: string[];
    };
    expect(resolveBody.data).toHaveLength(1);
    expect(resolveBody.data[0]).toMatchObject({
      externalProductId: "grahok-active",
      variantId: variantA,
    });
    expect(resolveBody.unmappedExternalProductIds).toEqual([
      "grahok-ignored",
      "pusti-only",
      "does-not-exist",
    ]);
  });
});
