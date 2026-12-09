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
  const email = `imports-${role.toLowerCase()}-${suffix()}@example.test`;
  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: `Imports ${role}`,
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
    sku: `SKU-${suffix()}`.toUpperCase(),
    baseUnitCode: unit.code,
  });
  await updateVariant(variant.id, { status: "ACTIVE" });
  return variant.id;
}

async function createTestStoreAndClient(userId: string, erpKey = "grahok") {
  const { createStore } = await import("@/modules/stores/stores");
  const { createIntegrationClient } = await import("@/modules/integrations/clients");
  const actor = {
    userId,
    requestId: `req-${suffix()}`,
    role: "OWNER" as const,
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

describe("Phase 10 ERP migration & import batches (integration)", () => {
  it("enforces OWNER/ADMIN RBAC on import endpoints", async () => {
    const importsRoute = await import(
      "@/app/api/v1/integrations/clients/[clientId]/imports/route"
    );
    const admin = await signUpAndGetCookie("ADMIN");
    const viewer = await signUpAndGetCookie("VIEWER");
    const { client } = await createTestStoreAndClient(admin.userId, "grahok");

    const unauth = await importsRoute.GET(
      new Request(`http://localhost:3000/api/v1/integrations/clients/${client.id}/imports`),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(unauth.status).toBe(401);

    const forbidden = await importsRoute.POST(
      new Request(`http://localhost:3000/api/v1/integrations/clients/${client.id}/imports`, {
        method: "POST",
        headers: { cookie: viewer.cookie, "content-type": "application/json" },
        body: JSON.stringify({
          dryRun: true,
          items: [{ rawPayload: { _id: "65f1a2b3c4d5e6f708090a1b", name: "X", sellPrice: 10 } }],
        }),
      }),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(forbidden.status).toBe(403);
  });

  it("runs dry-run validation without side effects, then executes live import, syncs prices, posts opening stock, and avoids duplicate openings", async () => {
    const importsRoute = await import(
      "@/app/api/v1/integrations/clients/[clientId]/imports/route"
    );
    const executeRoute = await import(
      "@/app/api/v1/integrations/clients/[clientId]/imports/[batchId]/execute/route"
    );
    const reconRoute = await import(
      "@/app/api/v1/integrations/clients/[clientId]/imports/[batchId]/reconciliation/route"
    );

    const owner = await signUpAndGetCookie("OWNER");
    const { store, client } = await createTestStoreAndClient(owner.userId, "grahok");
    const variantA = await createTestVariant();
    const variantB = await createTestVariant();

    const extIdA = `65f1a2b3c4d5e6f70809${suffix().slice(0, 4)}`;
    const extIdB = `65f1a2b3c4d5e6f70809${suffix().slice(0, 4)}`;

    // 1. Failing dry-run (duplicate externalProductId + unmapped item) leaves no catalog/stock writes.
    const badDryRunRes = await importsRoute.POST(
      new Request(`http://localhost:3000/api/v1/integrations/clients/${client.id}/imports`, {
        method: "POST",
        headers: { cookie: owner.cookie, "content-type": "application/json" },
        body: JSON.stringify({
          dryRun: true,
          sourceFilename: "bad-products.json",
          items: [
            {
              rawPayload: {
                _id: extIdA,
                name: "Mustard Oil 1L",
                sellPrice: "320.50",
                purchasePrice: 250,
                inStock: 25,
              },
              variantId: variantA,
            },
            {
              rawPayload: {
                _id: extIdA,
                name: "Duplicate Oil",
                sellPrice: 100,
                inStock: 5,
              },
              variantId: variantB,
            },
            {
              rawPayload: {
                _id: extIdB,
                name: "Unmapped Honey",
                sellPrice: 450,
                inStock: -3,
              },
            },
          ],
        }),
      }),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(badDryRunRes.status).toBe(201);
    const badDryRun = (await badDryRunRes.json()) as {
      id: string;
      status: string;
      dryRun: boolean;
      summary: {
        totalItems: number;
        mappedItems: number;
        failedItems: number;
        warningCount: number;
        errorCount: number;
        mappingsUpserted: number;
        openingMovementsPosted: number;
      };
      validationResults: Array<{ code: string; severity: string }>;
    };
    expect(badDryRun.status).toBe("FAILED");
    expect(badDryRun.dryRun).toBe(true);
    expect(badDryRun.summary.totalItems).toBe(3);
    expect(badDryRun.summary.mappedItems).toBe(1);
    expect(badDryRun.summary.failedItems).toBe(2);
    expect(badDryRun.summary.mappingsUpserted).toBe(0);
    expect(badDryRun.summary.openingMovementsPosted).toBe(0);
    expect(badDryRun.validationResults.map((v) => v.code)).toEqual(
      expect.arrayContaining([
        "DUPLICATE_EXTERNAL_PRODUCT_ID",
        "UNMAPPED_EXTERNAL_PRODUCT",
        "NEGATIVE_OPENING_STOCK",
      ]),
    );

    // Executing a FAILED dry-run returns 409 IMPORT_BATCH_NOT_EXECUTABLE.
    const execFailedRes = await executeRoute.POST(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/imports/${badDryRun.id}/execute`,
        {
          method: "POST",
          headers: { cookie: owner.cookie, "content-type": "application/json" },
          body: JSON.stringify({}),
        },
      ),
      { params: Promise.resolve({ clientId: client.id, batchId: badDryRun.id }) },
    );
    expect(execFailedRes.status).toBe(409);
    expect(await execFailedRes.json()).toMatchObject({
      code: "IMPORT_BATCH_NOT_EXECUTABLE",
    });

    // Verify zero side effects from dry-runs.
    const [mappingCount] = await sql<{ count: number }[]>`
      select count(*)::int as count from erp_product_mappings where client_id = ${client.id}::uuid
    `;
    const [spCount] = await sql<{ count: number }[]>`
      select count(*)::int as count from store_products where store_id = ${store.id}::uuid
    `;
    const [moveCount] = await sql<{ count: number }[]>`
      select count(*)::int as count from stock_movements where variant_id in (${variantA}::uuid, ${variantB}::uuid)
    `;
    expect(mappingCount?.count).toBe(0);
    expect(spCount?.count).toBe(0);
    expect(moveCount?.count).toBe(0);

    // 2. Clean dry-run with one positive stock product and one negative legacy inStock product.
    const dryRunRes = await importsRoute.POST(
      new Request(`http://localhost:3000/api/v1/integrations/clients/${client.id}/imports`, {
        method: "POST",
        headers: { cookie: owner.cookie, "content-type": "application/json" },
        body: JSON.stringify({
          dryRun: true,
          sourceFilename: "grahok-products.json",
          items: [
            {
              rawPayload: {
                _id: { $oid: extIdA },
                name: "Mustard Oil 1L",
                sellPrice: "320.50",
                purchasePrice: 250,
                inStock: 25.5,
              },
              variantId: variantA,
            },
            {
              rawPayload: {
                _id: extIdB,
                name: "Raw Honey 500g",
                sellPrice: 450,
                purchasePrice: 300,
                inStock: -3,
              },
              variantId: variantB,
            },
          ],
        }),
      }),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(dryRunRes.status).toBe(201);
    const dryRun = (await dryRunRes.json()) as {
      id: string;
      status: string;
      summary: { mappedItems: number; warningCount: number; openingMovementsPosted: number };
    };
    expect(dryRun.status).toBe("COMPLETED");
    expect(dryRun.summary.mappedItems).toBe(2);
    expect(dryRun.summary.warningCount).toBe(1);
    expect(dryRun.summary.openingMovementsPosted).toBe(0);

    // 3. Execute dry-run batch live.
    const execRes = await executeRoute.POST(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/imports/${dryRun.id}/execute`,
        {
          method: "POST",
          headers: { cookie: owner.cookie, "content-type": "application/json" },
          body: JSON.stringify({}),
        },
      ),
      { params: Promise.resolve({ clientId: client.id, batchId: dryRun.id }) },
    );
    expect(execRes.status).toBe(201);
    const liveBatch = (await execRes.json()) as {
      id: string;
      dryRun: boolean;
      status: string;
      summary: {
        mappingsUpserted: number;
        storeProductsSynced: number;
        openingMovementsPosted: number;
      };
    };
    expect(liveBatch.dryRun).toBe(false);
    expect(liveBatch.status).toBe("COMPLETED");
    expect(liveBatch.summary.mappingsUpserted).toBe(2);
    expect(liveBatch.summary.storeProductsSynced).toBe(2);
    // Only variantA had positive inStock; variantB (-3) never fabricated negative opening stock.
    expect(liveBatch.summary.openingMovementsPosted).toBe(1);

    // Check DB state: mappings, store_products, stock_pools, stock_movements, audit_log, outbox_events.
    const [poolA] = await sql<{ on_hand_quantity: string }[]>`
      select on_hand_quantity::text from stock_pools where variant_id = ${variantA}::uuid
    `;
    expect(poolA?.on_hand_quantity).toBe("25.500");

    const [spA] = await sql<{ enabled: boolean; price_minor_units: string }[]>`
      select enabled, price_minor_units::text from store_products
      where store_id = ${store.id}::uuid and variant_id = ${variantA}::uuid
    `;
    expect(spA?.enabled).toBe(true);
    expect(spA?.price_minor_units).toBe("32050");

    const outboxRows = await sql<{ event_type: string }[]>`
      select event_type from outbox_events
      where (store_id = ${store.id}::uuid and event_type = 'import.batch_completed')
         or (event_type = 'inventory.stock_adjusted' and payload->>'sourceId' = ${liveBatch.id})
    `;
    expect(outboxRows.map((r) => r.event_type)).toEqual(
      expect.arrayContaining(["import.batch_completed", "inventory.stock_adjusted"]),
    );

    const auditRows = await sql<{ action: string }[]>`
      select action from audit_log
      where entity_type = 'import_batch' and entity_id = ${liveBatch.id}
    `;
    expect(auditRows.map((r) => r.action)).toContain("import_batch.executed");

    // 4. Reconciliation report immediately after live import.
    const reconRes = await reconRoute.GET(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/imports/${liveBatch.id}/reconciliation`,
        { headers: { cookie: owner.cookie } },
      ),
      { params: Promise.resolve({ clientId: client.id, batchId: liveBatch.id }) },
    );
    expect(reconRes.status).toBe(200);
    const recon = (await reconRes.json()) as {
      summary: {
        activeMappingsMatched: number;
        priceMatchedCount: number;
        priceMismatchCount: number;
        stockMatchedCount: number;
        stockMismatchCount: number;
        negativeLegacyStockCount: number;
        totalLegacyOpeningStock: string;
        totalBatchOpeningPosted: string;
        totalInvexaOnHand: string;
        ledgerDriftCount: number;
      };
      ledgerDrift: unknown[];
    };
    expect(recon.summary).toMatchObject({
      activeMappingsMatched: 2,
      priceMatchedCount: 2,
      priceMismatchCount: 0,
      stockMatchedCount: 1,
      stockMismatchCount: 0,
      negativeLegacyStockCount: 1,
      totalLegacyOpeningStock: "25.500",
      totalBatchOpeningPosted: "25.500",
      totalInvexaOnHand: "25.500",
      ledgerDriftCount: 0,
    });
    expect(recon.ledgerDrift).toEqual([]);

    // 5. Re-importing same mapped products (without variantId, resolved via mapping) skips duplicate OPENING stock.
    const reimportRes = await importsRoute.POST(
      new Request(`http://localhost:3000/api/v1/integrations/clients/${client.id}/imports`, {
        method: "POST",
        headers: { cookie: owner.cookie, "content-type": "application/json" },
        body: JSON.stringify({
          dryRun: false,
          items: [
            {
              rawPayload: {
                _id: extIdA,
                name: "Mustard Oil 1L",
                sellPrice: "320.50",
                inStock: 25.5,
              },
            },
          ],
        }),
      }),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(reimportRes.status).toBe(201);
    const reimport = (await reimportRes.json()) as {
      summary: { openingMovementsPosted: number };
      validationResults: Array<{ code: string }>;
    };
    expect(reimport.summary.openingMovementsPosted).toBe(0);
    expect(reimport.validationResults.map((v) => v.code)).toEqual(
      expect.arrayContaining(["MAPPING_RESOLVED", "OPENING_STOCK_ALREADY_POSTED"]),
    );

    const [poolAfterReimport] = await sql<{ on_hand_quantity: string }[]>`
      select on_hand_quantity::text from stock_pools where variant_id = ${variantA}::uuid
    `;
    expect(poolAfterReimport?.on_hand_quantity).toBe("25.500");
  });

  it("supports WAREHOUSE opening stock, openingStockOverride, atomic failure rollback, list/cancel, and reconciliation divergence detection", async () => {
    const importsRoute = await import(
      "@/app/api/v1/integrations/clients/[clientId]/imports/route"
    );
    const detailRoute = await import(
      "@/app/api/v1/integrations/clients/[clientId]/imports/[batchId]/route"
    );
    const cancelRoute = await import(
      "@/app/api/v1/integrations/clients/[clientId]/imports/[batchId]/cancel/route"
    );
    const reconRoute = await import(
      "@/app/api/v1/integrations/clients/[clientId]/imports/[batchId]/reconciliation/route"
    );
    const { createWarehouse, grantStoreWarehouse } = await import(
      "@/modules/stores/warehouses"
    );
    const { postStockAdjustment, setTrackingMode } = await import(
      "@/modules/inventory/stock"
    );
    const { upsertStoreProduct } = await import("@/modules/catalog/store-products");

    const admin = await signUpAndGetCookie("ADMIN");
    const actor = { userId: admin.userId, requestId: `req-${suffix()}` };
    const { store, client } = await createTestStoreAndClient(admin.userId, "pustidhara");

    const whGranted = await createWarehouse(actor, {
      name: `Granted WH ${suffix()}`,
      code: `WH-${suffix()}`.toUpperCase(),
    });
    const whUngranted = await createWarehouse(actor, {
      name: `Ungranted WH ${suffix()}`,
      code: `WHU-${suffix()}`.toUpperCase(),
    });
    await grantStoreWarehouse(actor, store.id, whGranted.id, {
      isDefault: true,
      priority: 1,
    });

    const variantWh = await createTestVariant();
    const variantCentral = await createTestVariant();
    await setTrackingMode(actor, variantWh, {
      trackingMode: "WAREHOUSE",
      warehouseId: whGranted.id,
    });

    // 1. Live batch with an ungranted warehouse fails atomically with zero writes.
    const extWh = `65f2a2b3c4d5e6f70809${suffix().slice(0, 4)}`;
    const extCentral = `65f2a2b3c4d5e6f70809${suffix().slice(0, 4)}`;
    const failedLiveRes = await importsRoute.POST(
      new Request(`http://localhost:3000/api/v1/integrations/clients/${client.id}/imports`, {
        method: "POST",
        headers: { cookie: admin.cookie, "content-type": "application/json" },
        body: JSON.stringify({
          dryRun: false,
          items: [
            {
              rawPayload: { _id: extCentral, name: "Ghee", sellPrice: 900, inStock: 10 },
              variantId: variantCentral,
            },
            {
              rawPayload: { _id: extWh, name: "Atta", sellPrice: 120, inStock: 40 },
              variantId: variantWh,
              warehouseId: whUngranted.id,
            },
          ],
        }),
      }),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(failedLiveRes.status).toBe(201);
    const failedLive = (await failedLiveRes.json()) as {
      id: string;
      status: string;
      summary: { failedItems: number; openingMovementsPosted: number };
      validationResults: Array<{ code: string }>;
    };
    expect(failedLive.status).toBe("FAILED");
    expect(failedLive.summary.failedItems).toBe(1);
    expect(failedLive.summary.openingMovementsPosted).toBe(0);
    expect(failedLive.validationResults.map((v) => v.code)).toContain(
      "WAREHOUSE_ACCESS_DENIED",
    );

    const [spAfterFailed] = await sql<{ count: number }[]>`
      select count(*)::int as count from store_products where store_id = ${store.id}::uuid
    `;
    expect(spAfterFailed?.count).toBe(0);

    // Cancel the failed batch cleanly.
    const cancelFailedRes = await cancelRoute.POST(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/imports/${failedLive.id}/cancel`,
        { method: "POST", headers: { cookie: admin.cookie } },
      ),
      { params: Promise.resolve({ clientId: client.id, batchId: failedLive.id }) },
    );
    expect(cancelFailedRes.status).toBe(200);
    expect(await cancelFailedRes.json()).toMatchObject({ status: "CANCELLED" });

    // 2. Live batch with granted defaultWarehouseId (mixed CENTRAL + WAREHOUSE) and openingStockOverride.
    const okLiveRes = await importsRoute.POST(
      new Request(`http://localhost:3000/api/v1/integrations/clients/${client.id}/imports`, {
        method: "POST",
        headers: { cookie: admin.cookie, "content-type": "application/json" },
        body: JSON.stringify({
          dryRun: false,
          defaultWarehouseId: whGranted.id,
          items: [
            {
              rawPayload: { _id: extCentral, name: "Ghee", sellPrice: 900, inStock: -5 },
              variantId: variantCentral,
              openingStockOverride: "12.000",
            },
            {
              rawPayload: { _id: extWh, name: "Atta", sellPrice: 120, inStock: 40 },
              variantId: variantWh,
            },
          ],
        }),
      }),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(okLiveRes.status).toBe(201);
    const okLive = (await okLiveRes.json()) as {
      id: string;
      status: string;
      summary: {
        mappingsUpserted: number;
        storeProductsSynced: number;
        openingMovementsPosted: number;
      };
    };
    expect(okLive.status).toBe("COMPLETED");
    expect(okLive.summary.openingMovementsPosted).toBe(2);

    // Completed live batch cannot be cancelled.
    const cancelLiveRes = await cancelRoute.POST(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/imports/${okLive.id}/cancel`,
        { method: "POST", headers: { cookie: admin.cookie } },
      ),
      { params: Promise.resolve({ clientId: client.id, batchId: okLive.id }) },
    );
    expect(cancelLiveRes.status).toBe(409);
    expect(await cancelLiveRes.json()).toMatchObject({
      code: "IMPORT_BATCH_NOT_CANCELLABLE",
    });

    // Verify list + detail endpoints.
    const listRes = await importsRoute.GET(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/imports?dryRun=false&status=COMPLETED&limit=1`,
        { headers: { cookie: admin.cookie } },
      ),
      { params: Promise.resolve({ clientId: client.id }) },
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { data: Array<{ id: string }> };
    expect(listBody.data).toHaveLength(1);
    expect(listBody.data[0]?.id).toBe(okLive.id);

    const detailRes = await detailRoute.GET(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/imports/${okLive.id}`,
        { headers: { cookie: admin.cookie } },
      ),
      { params: Promise.resolve({ clientId: client.id, batchId: okLive.id }) },
    );
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as { items: unknown[] };
    expect(detailBody.items).toHaveLength(2);

    // 3. Mutate price and warehouse stock manually, then confirm reconciliation catches divergence.
    await upsertStoreProduct(store.id, variantWh, { price: "135.00" });
    await postStockAdjustment(actor, {
      variantId: variantWh,
      warehouseId: whGranted.id,
      movementType: "ADJUSTMENT",
      quantityDelta: "5.000",
    });

    const reconRes = await reconRoute.GET(
      new Request(
        `http://localhost:3000/api/v1/integrations/clients/${client.id}/imports/${okLive.id}/reconciliation`,
        { headers: { cookie: admin.cookie } },
      ),
      { params: Promise.resolve({ clientId: client.id, batchId: okLive.id }) },
    );
    expect(reconRes.status).toBe(200);
    const recon = (await reconRes.json()) as {
      summary: {
        priceMatchedCount: number;
        priceMismatchCount: number;
        stockMismatchCount: number;
        ledgerDriftCount: number;
      };
      items: Array<{
        externalProductId: string;
        priceMatch: boolean | null;
        stockMatch: boolean | null;
        stockDelta: string | null;
        invexaOnHand: string | null;
      }>;
    };
    expect(recon.summary.priceMatchedCount).toBe(1);
    expect(recon.summary.priceMismatchCount).toBe(1);
    expect(recon.summary.stockMismatchCount).toBe(1);
    expect(recon.summary.ledgerDriftCount).toBe(0);

    const whItem = recon.items.find((i) => i.externalProductId === extWh);
    expect(whItem).toMatchObject({
      priceMatch: false,
      stockMatch: false,
      stockDelta: "5.000",
      invexaOnHand: "45.000",
    });
  });
});
