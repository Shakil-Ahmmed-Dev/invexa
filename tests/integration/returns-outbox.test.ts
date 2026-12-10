import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifyWebhookSignature } from "@/lib/signature";
import type { SessionUser } from "@/server/authz";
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

async function createUser(role: SessionUser["role"]): Promise<SessionUser> {
  const id = `user-${randomUUID()}`;
  const email = `${id}@example.test`;
  await sql`
    insert into "user" (id, name, email, role)
    values (${id}, ${role}, ${email}, ${role})
  `;
  return { id, name: role, email, role, mustChangePassword: false };
}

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

async function newStore(retryConfig?: Record<string, unknown>) {
  const { createStore, updateStoreSettings } = await import("@/modules/stores/stores");
  const store = await createStore(actor(), {
    name: `Store ${suffix()}`,
    slug: `store-${suffix()}`,
    settings: { reservationPolicyType: "MANUAL" },
  });
  if (retryConfig) {
    await updateStoreSettings(actor(), store.id, {
      webhookRetryConfig: retryConfig,
    });
  }
  return store;
}

async function startWebhookReceiver(
  handler: (req: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: string;
  }) => { status: number; body?: string },
) {
  const received: Array<{
    headers: Record<string, string | string[] | undefined>;
    rawBody: string;
    json: Record<string, unknown>;
  }> = [];

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const json = JSON.parse(rawBody) as Record<string, unknown>;
      received.push({ headers: req.headers, rawBody, json });
      const result = handler({ headers: req.headers, rawBody });
      res.statusCode = result.status;
      res.end(result.body ?? "ok");
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected TCP address");
  }
  const url = `http://127.0.0.1:${address.port}/webhook`;
  return {
    url,
    received,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  };
}

describe("stock returns", () => {
  it("supports CENTRAL RESTOCK, WRITE_OFF, fulfillment checks, and zero reconciliation drift", async () => {
    const { upsertStoreProduct } = await import("@/modules/catalog/store-products");
    const { getVariantStock, postStockAdjustment } = await import(
      "@/modules/inventory/stock"
    );
    const { reconcileInventory } = await import(
      "@/modules/inventory/reconciliation"
    );
    const { createReservation, fulfillReservation } = await import(
      "@/modules/reservations/reservations"
    );
    const { getReturn, listReturns, recordReturn } = await import(
      "@/modules/returns/returns"
    );
    const { authorizeStore } = await import("@/server/authz");
    const { upsertStoreMember } = await import("@/modules/stores/members");

    const store = await newStore();
    const otherStore = await newStore();
    const variantId = await newVariant();
    const otherVariantId = await newVariant();

    await upsertStoreProduct(store.id, variantId, { enabled: true, price: "15.00" });
    await postStockAdjustment(actor(), {
      variantId,
      movementType: "OPENING",
      quantityDelta: "10.000",
    });

    const { reservation } = await createReservation(actor(), store.id, {
      externalOrderId: `ORD-${suffix()}`,
      items: [{ variantId, quantity: "4.000" }],
    });
    const { result: fulfilled } = await fulfillReservation(
      actor(),
      store.id,
      reservation.id,
      {
        externalReference: `FUL-${suffix()}`,
        items: [{ variantId, quantity: "4.000" }],
      },
    );

    // Stock is now 6.000 onHand, 0 reserved
    const restocked = await recordReturn(actor(), store.id, {
      variantId,
      quantity: "2.000",
      disposition: "RESTOCK",
      reasonCode: "CUSTOMER_RETURN",
      note: "Unopened item",
      fulfillmentId: fulfilled.fulfillment.id,
      externalOrderId: reservation.externalOrderId,
    });
    expect(restocked.disposition).toBe("RESTOCK");
    expect(restocked.stockMovementId).toBeTruthy();

    const afterRestock = await getVariantStock(variantId);
    expect(afterRestock.onHand).toBe("8.000");

    // WRITE_OFF records immutable return without touching stock
    const writtenOff = await recordReturn(actor(), store.id, {
      variantId,
      quantity: "1.000",
      disposition: "WRITE_OFF",
      reasonCode: "DAMAGED",
      fulfillmentId: fulfilled.fulfillment.id,
    });
    expect(writtenOff.disposition).toBe("WRITE_OFF");
    expect(writtenOff.stockMovementId).toBeNull();

    const afterWriteOff = await getVariantStock(variantId);
    expect(afterWriteOff.onHand).toBe("8.000");

    // Fulfillment mismatch and cross-store rejection
    await expect(
      recordReturn(actor(), store.id, {
        variantId: otherVariantId,
        quantity: "1.000",
        disposition: "WRITE_OFF",
        reasonCode: "WRONG_VARIANT",
        fulfillmentId: fulfilled.fulfillment.id,
      }),
    ).rejects.toMatchObject({ status: 422, code: "RETURN_FULFILLMENT_MISMATCH" });

    await expect(
      recordReturn(actor(), otherStore.id, {
        variantId,
        quantity: "1.000",
        disposition: "WRITE_OFF",
        reasonCode: "CROSS_STORE",
        fulfillmentId: fulfilled.fulfillment.id,
      }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });

    // List & detail
    const fetched = await getReturn(restocked.id);
    expect(fetched).toEqual(restocked);

    const listed = await listReturns({ limit: 10, storeId: store.id }, null);
    expect(listed.data.map((r) => r.id)).toEqual([writtenOff.id, restocked.id]);

    // RBAC check: VIEWER can read, cannot write; invisible store returns 404
    const viewer = await createUser("VIEWER");
    await upsertStoreMember(actor(), store.id, viewer.id, "VIEWER");
    await expect(authorizeStore(viewer, store.id)).resolves.toMatchObject({
      role: "VIEWER",
    });
    await expect(
      authorizeStore(viewer, store.id, { write: true }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(authorizeStore(viewer, otherStore.id)).rejects.toMatchObject({
      status: 404,
    });

    // Zero reconciliation drift
    const recon = await reconcileInventory({ limit: 500 });
    expect(recon.drift).toEqual([]);
  });

  it("enforces WAREHOUSE tracking mode, warehouse access, and integration idempotency on returns", async () => {
    const {
      createIntegrationClient,
    } = await import("@/modules/integrations/clients");
    const { createIntegrationCredential } = await import(
      "@/modules/integrations/credentials"
    );
    const {
      getVariantStock,
      postStockAdjustment,
      setTrackingMode,
    } = await import("@/modules/inventory/stock");
    const { reconcileInventory } = await import(
      "@/modules/inventory/reconciliation"
    );
    const { recordReturn } = await import("@/modules/returns/returns");
    const { createWarehouse, grantStoreWarehouse } = await import(
      "@/modules/stores/warehouses"
    );
    const integrationReturnsRoute = await import(
      "@/app/api/v1/integration/returns/route"
    );

    const store = await newStore();
    const warehouse = await createWarehouse(actor(), {
      name: `WH ${suffix()}`,
      code: `WH_${suffix()}`.toUpperCase(),
    });
    const ungrantedWarehouse = await createWarehouse(actor(), {
      name: `WH2 ${suffix()}`,
      code: `WH2_${suffix()}`.toUpperCase(),
    });
    await grantStoreWarehouse(actor(), store.id, warehouse.id, {
      isDefault: true,
      priority: 1,
    });

    const variantId = await newVariant();
    await setTrackingMode(actor(), variantId, { trackingMode: "WAREHOUSE" });
    await postStockAdjustment(actor(), {
      variantId,
      warehouseId: warehouse.id,
      movementType: "OPENING",
      quantityDelta: "5.000",
    });

    await expect(
      recordReturn(actor(), store.id, {
        variantId,
        quantity: "1.000",
        disposition: "RESTOCK",
        reasonCode: "MISSING_WH",
      }),
    ).rejects.toMatchObject({ status: 422, code: "TRACKING_MODE_MISMATCH" });

    await expect(
      recordReturn(actor(), store.id, {
        variantId,
        warehouseId: ungrantedWarehouse.id,
        quantity: "1.000",
        disposition: "RESTOCK",
        reasonCode: "NO_ACCESS",
      }),
    ).rejects.toMatchObject({ status: 403, code: "WAREHOUSE_ACCESS_DENIED" });

    const client = await createIntegrationClient(actor(), {
      storeId: store.id,
      name: "Returns ERP",
      erpKey: "grahok",
    });
    const readOnly = await createIntegrationCredential(actor(), client.id, {
      scopes: ["events:read"],
    });
    const returnsWriter = await createIntegrationCredential(actor(), client.id, {
      scopes: ["returns:write"],
    });

    // Missing scope -> 403
    const forbidden = await integrationReturnsRoute.POST(
      new Request("https://invexa.test/api/v1/integration/returns", {
        method: "POST",
        headers: {
          "x-api-key": readOnly.apiKey,
          "idempotency-key": "ret-1",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          variantId,
          warehouseId: warehouse.id,
          quantity: "2.000",
          disposition: "RESTOCK",
          reasonCode: "RETURN_OK",
        }),
      }),
    );
    expect(forbidden.status).toBe(403);

    const payload = JSON.stringify({
      variantId,
      warehouseId: warehouse.id,
      quantity: "2.000",
      disposition: "RESTOCK",
      reasonCode: "RETURN_OK",
    });
    const createRes = await integrationReturnsRoute.POST(
      new Request("https://invexa.test/api/v1/integration/returns", {
        method: "POST",
        headers: {
          "x-api-key": returnsWriter.apiKey,
          "idempotency-key": "ret-key-1",
          "content-type": "application/json",
        },
        body: payload,
      }),
    );
    expect(createRes.status).toBe(201);
    const createdReturn = (await createRes.json()) as { id: string };

    // Replay same Idempotency-Key -> 201 cached with Idempotency-Replayed: true
    const replayRes = await integrationReturnsRoute.POST(
      new Request("https://invexa.test/api/v1/integration/returns", {
        method: "POST",
        headers: {
          "x-api-key": returnsWriter.apiKey,
          "idempotency-key": "ret-key-1",
          "content-type": "application/json",
        },
        body: payload,
      }),
    );
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers.get("idempotency-replayed")).toBe("true");
    expect((await replayRes.json()) as { id: string }).toMatchObject({
      id: createdReturn.id,
    });

    const stock = await getVariantStock(variantId);
    expect(stock.onHand).toBe("7.000");

    const recon = await reconcileInventory({ limit: 500 });
    expect(recon.drift).toEqual([]);
  });
});

describe("outbox webhooks, HMAC delivery, retries/dead-letter, pull feed & replay", () => {
  it("delivers signed webhooks post-commit, supports secret rotation grace, retries via tick, dead-letters, and replays", async () => {
    const { createIntegrationClient } = await import(
      "@/modules/integrations/clients"
    );
    const {
      createWebhookEndpoint,
      listWebhookEndpoints,
      rotateWebhookSecret,
    } = await import("@/modules/outbox/webhooks");
    const {
      listOutboxDeliveries,
      replayOutboxDelivery,
      replayOutboxEvent,
    } = await import("@/modules/outbox/delivery");
    const { recordReturn } = await import("@/modules/returns/returns");
    const tickRoute = await import("@/app/api/internal/tick/route");

    let mode: "ok" | "fail" = "ok";
    const receiver = await startWebhookReceiver(() =>
      mode === "ok" ? { status: 200 } : { status: 500, body: "boom" },
    );

    try {
      const store = await newStore({ maxAttempts: 2, baseBackoffSeconds: 5 });
      const variantId = await newVariant();
      const client = await createIntegrationClient(actor(), {
        storeId: store.id,
        name: "Webhook ERP",
        erpKey: "pushtidhara",
      });

      const createdWebhook = await createWebhookEndpoint(actor(), client.id, {
        url: receiver.url,
        isActive: true,
      });
      expect(createdWebhook.signingSecret.startsWith("whsec_")).toBe(true);

      // Only one active webhook per client allowed
      await expect(
        createWebhookEndpoint(actor(), client.id, {
          url: receiver.url,
          isActive: true,
        }),
      ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });

      // Listing webhooks never exposes secrets
      const listedWebhooks = await listWebhookEndpoints(client.id);
      expect(listedWebhooks.data).toHaveLength(1);
      expect(JSON.stringify(listedWebhooks)).not.toContain(
        createdWebhook.signingSecret,
      );

      // Rotate secret -> dual signatures accepted with old or new secret
      const rotated = await rotateWebhookSecret(
        actor(),
        client.id,
        createdWebhook.webhook.id,
      );
      expect(rotated.webhook.hasPreviousSecret).toBe(true);
      expect(rotated.signingSecret).not.toBe(createdWebhook.signingSecret);

      // Trigger domain event -> best-effort webhook delivery fires
      await recordReturn(actor(), store.id, {
        variantId,
        quantity: "1.000",
        disposition: "WRITE_OFF",
        reasonCode: "HOOK_TEST_1",
      });
      expect(receiver.received).toHaveLength(1);
      const firstReq = receiver.received[0]!;
      expect(firstReq.headers["x-invexa-event-type"]).toBe("return.recorded");
      expect(firstReq.headers["x-invexa-event-id"]).toBeTruthy();
      expect(firstReq.headers["x-invexa-delivery-id"]).toBeTruthy();

      // Both old and new signing secrets verify during rotation grace
      expect(
        verifyWebhookSignature({
          rawBody: firstReq.rawBody,
          signatureHeader: String(firstReq.headers["x-invexa-signature"] ?? ""),
          timestampHeader: String(firstReq.headers["x-invexa-timestamp"] ?? ""),
          secrets: [createdWebhook.signingSecret],
        }),
      ).toBe(true);
      expect(
        verifyWebhookSignature({
          rawBody: firstReq.rawBody,
          signatureHeader: String(firstReq.headers["x-invexa-signature"] ?? ""),
          timestampHeader: String(firstReq.headers["x-invexa-timestamp"] ?? ""),
          secrets: [rotated.signingSecret],
        }),
      ).toBe(true);

      // Failing receiver -> FAILED -> retry via tick -> DEAD_LETTER (maxAttempts = 2)
      mode = "fail";
      const ret2 = await recordReturn(actor(), store.id, {
        variantId,
        quantity: "1.000",
        disposition: "WRITE_OFF",
        reasonCode: "HOOK_FAIL",
      });
      expect(ret2.id).toBeTruthy();

      const failedList = await listOutboxDeliveries({
        limit: 10,
        clientId: client.id,
        status: "FAILED",
      });
      expect(failedList.data).toHaveLength(1);
      const failedDelivery = failedList.data[0]!;
      expect(failedDelivery.attempt).toBe(2);
      expect(failedDelivery.responseStatus).toBe(500);

      // Fast-forward next_attempt_at so tick picks it up immediately
      await sql`
        update "outbox_deliveries"
        set "next_attempt_at" = now() - interval '1 second'
        where "id" = ${failedDelivery.id}
      `;

      const tickRes = await tickRoute.POST(
        new Request("https://invexa.test/api/internal/tick", {
          method: "POST",
          headers: {
            authorization: `Bearer ${process.env.CRON_SECRET}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ categories: ["outbox"] }),
        }),
      );
      expect(tickRes.status).toBe(200);
      const tickJson = (await tickRes.json()) as {
        processed: number;
        failed: number;
        deadLettered: number;
      };
      expect(tickJson.deadLettered).toBeGreaterThanOrEqual(1);

      const deadList = await listOutboxDeliveries({
        limit: 10,
        clientId: client.id,
        status: "DEAD_LETTER",
      });
      expect(deadList.data.map((d) => d.id)).toContain(failedDelivery.id);

      // Fix receiver and replay the dead-lettered delivery
      mode = "ok";
      const replayedDelivery = await replayOutboxDelivery(
        actor(),
        failedDelivery.id,
      );
      expect(replayedDelivery.status).toBe("DELIVERED");
      expect(replayedDelivery.attempt).toBe(3);

      // Also replay by eventId
      const eventReplay = await replayOutboxEvent(actor(), failedDelivery.eventId, {
        clientId: client.id,
      });
      expect(eventReplay.deliveries).toHaveLength(1);
      expect(eventReplay.deliveries[0]!.status).toBe("DELIVERED");
      expect(eventReplay.deliveries[0]!.attempt).toBe(4);
    } finally {
      await receiver.close();
    }
  });

  it("exposes commit-safe store-isolated publication_seq pull feed", async () => {
    const { createIntegrationClient } = await import(
      "@/modules/integrations/clients"
    );
    const { createIntegrationCredential } = await import(
      "@/modules/integrations/credentials"
    );
    const { recordReturn } = await import("@/modules/returns/returns");
    const integrationEventsRoute = await import(
      "@/app/api/v1/integration/events/route"
    );

    const storeA = await newStore();
    const storeB = await newStore();
    const variantId = await newVariant();

    const clientA = await createIntegrationClient(actor(), {
      storeId: storeA.id,
      name: "Feed ERP A",
      erpKey: "grahok",
    });
    const credA = await createIntegrationCredential(actor(), clientA.id, {
      scopes: ["events:read"],
    });
    const noScopeCredA = await createIntegrationCredential(actor(), clientA.id, {
      scopes: ["catalog:read"],
    });

    // Forbidden without events:read
    const forbidden = await integrationEventsRoute.GET(
      new Request("https://invexa.test/api/v1/integration/events", {
        headers: { "x-api-key": noScopeCredA.apiKey },
      }),
    );
    expect(forbidden.status).toBe(403);

    // Emit 2 events for storeA and 1 event for storeB
    const rA1 = await recordReturn(actor(), storeA.id, {
      variantId,
      quantity: "1.000",
      disposition: "WRITE_OFF",
      reasonCode: "FEED_A1",
    });
    const rB1 = await recordReturn(actor(), storeB.id, {
      variantId,
      quantity: "1.000",
      disposition: "WRITE_OFF",
      reasonCode: "FEED_B1",
    });
    const rA2 = await recordReturn(actor(), storeA.id, {
      variantId,
      quantity: "1.000",
      disposition: "WRITE_OFF",
      reasonCode: "FEED_A2",
    });

    // Malformed cursor -> 400 INVALID_CURSOR
    const badCursorRes = await integrationEventsRoute.GET(
      new Request(
        "https://invexa.test/api/v1/integration/events?cursor=invalid-cursor",
        { headers: { "x-api-key": credA.apiKey } },
      ),
    );
    expect(badCursorRes.status).toBe(400);

    // Page through events for storeA (limit=1, eventType=return.recorded)
    const seenReturnIds: string[] = [];
    const seenSeqs: number[] = [];
    let cursor: string | null = null;
    let hasMore = true;

    while (hasMore) {
      const qs = new URLSearchParams({
        limit: "1",
        eventType: "return.recorded",
      });
      if (cursor) qs.set("cursor", cursor);

      const res = await integrationEventsRoute.GET(
        new Request(`https://invexa.test/api/v1/integration/events?${qs.toString()}`, {
          headers: { "x-api-key": credA.apiKey },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        data: Array<{
          publicationSeq: number;
          storeId: string | null;
          payload: { id: string };
        }>;
        nextCursor: string | null;
        hasMore: boolean;
      };

      for (const ev of body.data) {
        expect(ev.storeId).toBe(storeA.id);
        seenSeqs.push(ev.publicationSeq);
        seenReturnIds.push(ev.payload.id);
      }
      cursor = body.nextCursor;
      hasMore = body.hasMore;
    }

    expect(seenReturnIds).toContain(rA1.id);
    expect(seenReturnIds).toContain(rA2.id);
    expect(seenReturnIds).not.toContain(rB1.id);
    for (let i = 1; i < seenSeqs.length; i++) {
      expect(seenSeqs[i]!).toBeGreaterThan(seenSeqs[i - 1]!);
    }
  });
});
