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
const touchedVariants: string[] = [];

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

async function newVariant(options?: { status?: "DRAFT" | "ACTIVE" | "ARCHIVED" }) {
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
  const targetStatus = options?.status ?? "ACTIVE";
  if (targetStatus !== "DRAFT") {
    await updateVariant(variant.id, { status: targetStatus });
  }
  touchedVariants.push(variant.id);
  return variant.id;
}

async function newStore(options?: {
  policy?: "MANUAL" | "AUTOMATIC";
  ttlSeconds?: number;
}) {
  const { createStore } = await import("@/modules/stores/stores");
  return createStore(actor(), {
    name: `Store ${suffix()}`,
    slug: `store-${suffix()}`,
    settings: {
      reservationPolicyType: options?.policy ?? "MANUAL",
      automaticReservationTtlSeconds: options?.ttlSeconds ?? 3600,
    },
  });
}

async function enableInStore(storeId: string, variantId: string, price = "10.00") {
  const { upsertStoreProduct } = await import("@/modules/catalog/store-products");
  return upsertStoreProduct(storeId, variantId, { enabled: true, price });
}

async function newWarehouse() {
  const { createWarehouse } = await import("@/modules/stores/warehouses");
  return createWarehouse(actor(), {
    name: `Warehouse ${suffix()}`,
    code: `WH-${suffix()}`.toUpperCase(),
  });
}

async function grantWarehouse(storeId: string, warehouseId: string) {
  const { grantStoreWarehouse } = await import("@/modules/stores/warehouses");
  return grantStoreWarehouse(actor(), storeId, warehouseId, { isDefault: true });
}

async function openStock(variantId: string, quantity: string) {
  const { postStockAdjustment } = await import("@/modules/inventory/stock");
  return postStockAdjustment(actor(), {
    variantId,
    movementType: "OPENING",
    quantityDelta: quantity,
  });
}

async function driftFor(variantIds: string[]) {
  const { reconcileInventory } = await import("@/modules/inventory/reconciliation");
  const set = new Set(variantIds);
  const drift = [];
  let cursor: string | undefined;
  do {
    const page = await reconcileInventory({ limit: 500, cursor });
    drift.push(...page.drift.filter((entry) => set.has(entry.variantId)));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return drift;
}

describe("availability", () => {
  it("reports CENTRAL and WAREHOUSE availability and lazily expires due holds", async () => {
    const { getStoreAvailability } = await import("@/modules/reservations/availability");
    const { createReservation } = await import("@/modules/reservations/reservations");
    const { setTrackingMode, postStockAdjustment } = await import(
      "@/modules/inventory/stock"
    );

    const store = await newStore({ policy: "AUTOMATIC", ttlSeconds: 60 });
    const central = await newVariant();
    const warehouseVar = await newVariant();
    await enableInStore(store.id, central);
    await enableInStore(store.id, warehouseVar);

    await openStock(central, "10.000");
    await openStock(warehouseVar, "7.000");
    const wh1 = await newWarehouse();
    const wh2 = await newWarehouse();
    await setTrackingMode(actor(), warehouseVar, {
      trackingMode: "WAREHOUSE",
      warehouseId: wh1.id,
    });
    await postStockAdjustment(actor(), {
      variantId: warehouseVar,
      warehouseId: wh2.id,
      movementType: "OPENING",
      quantityDelta: "3.000",
    });

    const { reservation } = await createReservation(actor(), store.id, {
      externalOrderId: `ORD-${suffix()}`,
      items: [
        { variantId: central, quantity: "4.000" },
        { variantId: warehouseVar, quantity: "5.000" },
      ],
    });

    const live = await getStoreAvailability(store.id, [central, warehouseVar]);
    expect(live.data).toEqual([
      {
        variantId: central,
        trackingMode: "CENTRAL",
        onHand: "10.000",
        reserved: "4.000",
        available: "6.000",
      },
      {
        variantId: warehouseVar,
        trackingMode: "WAREHOUSE",
        onHand: "10.000",
        reserved: "5.000",
        available: "5.000",
      },
    ]);

    // Backdate expiry and verify availability read releases the held quantities.
    await sql`
      update reservations
         set expires_at = now() - interval '5 minutes'
       where id = ${reservation.id}
    `;

    const afterExpiry = await getStoreAvailability(store.id, [central, warehouseVar]);
    expect(afterExpiry.data).toEqual([
      {
        variantId: central,
        trackingMode: "CENTRAL",
        onHand: "10.000",
        reserved: "0.000",
        available: "10.000",
      },
      {
        variantId: warehouseVar,
        trackingMode: "WAREHOUSE",
        onHand: "10.000",
        reserved: "0.000",
        available: "10.000",
      },
    ]);
  });
});

describe("reservation creation & concurrency", () => {
  it("enforces store enablement, archived store, all-or-nothing stock, and idempotency", async () => {
    const { createReservation } = await import("@/modules/reservations/reservations");
    const { updateStore } = await import("@/modules/stores/stores");

    const store = await newStore({ policy: "MANUAL" });
    const v1 = await newVariant();
    const v2 = await newVariant();
    const disabledVariant = await newVariant();
    const draftVariant = await newVariant({ status: "DRAFT" });
    await enableInStore(store.id, v1);
    await enableInStore(store.id, v2);
    await enableInStore(store.id, draftVariant);
    await openStock(v1, "5.000");
    await openStock(v2, "2.000");
    await openStock(disabledVariant, "10.000");
    await openStock(draftVariant, "10.000");

    // Disabled / unconfigured store product and DRAFT variants are rejected.
    await expect(
      createReservation(actor(), store.id, {
        externalOrderId: `ORD-${suffix()}`,
        items: [{ variantId: disabledVariant, quantity: "1" }],
      }),
    ).rejects.toMatchObject({ code: "PRODUCT_NOT_AVAILABLE_IN_STORE" });

    await expect(
      createReservation(actor(), store.id, {
        externalOrderId: `ORD-${suffix()}`,
        items: [{ variantId: draftVariant, quantity: "1" }],
      }),
    ).rejects.toMatchObject({ code: "PRODUCT_NOT_AVAILABLE_IN_STORE" });

    // All-or-nothing rollback: v1 has enough stock, v2 does not -> v1 reserved remains 0.
    await expect(
      createReservation(actor(), store.id, {
        externalOrderId: `ORD-${suffix()}`,
        items: [
          { variantId: v1, quantity: "3" },
          { variantId: v2, quantity: "3" },
        ],
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });

    const [pool1] = await sql<{ reserved_quantity: string }[]>`
      select reserved_quantity::text from stock_pools where variant_id = ${v1}
    `;
    expect(Number(pool1?.reserved_quantity ?? 0)).toBe(0);

    // Idempotent replay vs conflict.
    const orderId = `ORD-${suffix()}`;
    const first = await createReservation(actor(), store.id, {
      externalOrderId: orderId,
      items: [
        { variantId: v1, quantity: "2" },
        { variantId: v2, quantity: "1" },
      ],
    });
    expect(first.created).toBe(true);
    expect(first.reservation.policyType).toBe("MANUAL");
    expect(first.reservation.expiresAt).toBeNull();

    const replay = await createReservation(actor(), store.id, {
      externalOrderId: orderId,
      items: [
        { variantId: v2, quantity: "1.000" },
        { variantId: v1, quantity: "2.000" },
      ],
    });
    expect(replay.created).toBe(false);
    expect(replay.reservation.id).toBe(first.reservation.id);

    await expect(
      createReservation(actor(), store.id, {
        externalOrderId: orderId,
        items: [{ variantId: v1, quantity: "2" }],
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Archived store rejects reservation creation.
    const archivedStore = await newStore();
    await enableInStore(archivedStore.id, v1);
    await updateStore(actor(), archivedStore.id, { status: "ARCHIVED" });
    await expect(
      createReservation(actor(), archivedStore.id, {
        externalOrderId: `ORD-${suffix()}`,
        items: [{ variantId: v1, quantity: "1" }],
      }),
    ).rejects.toMatchObject({ code: "STORE_ARCHIVED" });
  });

  it("serialises concurrent creates racing for the last units", async () => {
    const { createReservation } = await import("@/modules/reservations/reservations");
    const store = await newStore({ policy: "MANUAL" });
    const v = await newVariant();
    await enableInStore(store.id, v);
    await openStock(v, "5.000");

    const results = await Promise.allSettled([
      createReservation(actor(), store.id, {
        externalOrderId: `RACE-A-${suffix()}`,
        items: [{ variantId: v, quantity: "3" }],
      }),
      createReservation(actor(), store.id, {
        externalOrderId: `RACE-B-${suffix()}`,
        items: [{ variantId: v, quantity: "3" }],
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "INSUFFICIENT_STOCK",
    });
  });
});

describe("fulfillment & cancellation", () => {
  it("supports partial & full fulfillment in CENTRAL mode (with optional traceability) and idempotent replay", async () => {
    const { createReservation, fulfillReservation } = await import(
      "@/modules/reservations/reservations"
    );

    const store = await newStore();
    const wh = await newWarehouse();
    await grantWarehouse(store.id, wh.id);

    const v1 = await newVariant();
    const v2 = await newVariant();
    await enableInStore(store.id, v1);
    await enableInStore(store.id, v2);
    await openStock(v1, "10.000");
    await openStock(v2, "6.000");

    const { reservation } = await createReservation(actor(), store.id, {
      externalOrderId: `ORD-${suffix()}`,
      items: [
        { variantId: v1, quantity: "4" },
        { variantId: v2, quantity: "2" },
      ],
    });

    // Partial fulfillment with optional warehouseId traceability in CENTRAL mode.
    const ref1 = `SHIP-${suffix()}`;
    const part1 = await fulfillReservation(actor(), store.id, reservation.id, {
      externalReference: ref1,
      warehouseId: wh.id,
      items: [{ variantId: v1, quantity: "1.5" }],
    });
    expect(part1.created).toBe(true);
    expect(part1.result.fulfillment.warehouseId).toBe(wh.id);
    expect(part1.result.reservation.status).toBe("PARTIALLY_FULFILLED");

    // Verify CENTRAL stock_movements row still keeps warehouse_id = null.
    const movementId = part1.result.fulfillment.items[0]!.stockMovementId;
    const [movRow] = await sql<{ warehouse_id: string | null }[]>`
      select warehouse_id from stock_movements where id = ${movementId}
    `;
    expect(movRow?.warehouse_id).toBeNull();

    // Idempotent replay with same reference + payload.
    const replay = await fulfillReservation(actor(), store.id, reservation.id, {
      externalReference: ref1,
      warehouseId: wh.id,
      items: [{ variantId: v1, quantity: "1.500" }],
    });
    expect(replay.created).toBe(false);
    expect(replay.result.fulfillment.id).toBe(part1.result.fulfillment.id);

    // Same reference with different payload returns CONFLICT.
    await expect(
      fulfillReservation(actor(), store.id, reservation.id, {
        externalReference: ref1,
        warehouseId: wh.id,
        items: [{ variantId: v1, quantity: "1.000" }],
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Over-fulfillment is rejected.
    await expect(
      fulfillReservation(actor(), store.id, reservation.id, {
        externalReference: `SHIP-${suffix()}`,
        items: [{ variantId: v1, quantity: "3.000" }],
      }),
    ).rejects.toMatchObject({ code: "FULFILLMENT_EXCEEDS_RESERVED" });

    // Complete remaining items.
    const part2 = await fulfillReservation(actor(), store.id, reservation.id, {
      externalReference: `SHIP-${suffix()}`,
      items: [
        { variantId: v1, quantity: "2.5" },
        { variantId: v2, quantity: "2" },
      ],
    });
    expect(part2.result.reservation.status).toBe("FULFILLED");

    // Fulfilling an already FULFILLED reservation fails with RESERVATION_NOT_ACTIVE.
    await expect(
      fulfillReservation(actor(), store.id, reservation.id, {
        externalReference: `SHIP-${suffix()}`,
        items: [{ variantId: v1, quantity: "1" }],
      }),
    ).rejects.toMatchObject({ code: "RESERVATION_NOT_ACTIVE" });
  });

  it("enforces WAREHOUSE mode warehouse requirement, access grant, and per-warehouse stock", async () => {
    const { createReservation, fulfillReservation } = await import(
      "@/modules/reservations/reservations"
    );
    const { setTrackingMode, postStockAdjustment } = await import(
      "@/modules/inventory/stock"
    );

    const store = await newStore();
    const grantedWh = await newWarehouse();
    const ungrantedWh = await newWarehouse();
    await grantWarehouse(store.id, grantedWh.id);

    const v = await newVariant();
    await enableInStore(store.id, v);
    await openStock(v, "4.000");
    await setTrackingMode(actor(), v, {
      trackingMode: "WAREHOUSE",
      warehouseId: grantedWh.id,
    });
    await postStockAdjustment(actor(), {
      variantId: v,
      warehouseId: ungrantedWh.id,
      movementType: "OPENING",
      quantityDelta: "6.000",
    });

    const { reservation } = await createReservation(actor(), store.id, {
      externalOrderId: `ORD-${suffix()}`,
      items: [{ variantId: v, quantity: "6.000" }],
    });

    // Missing warehouseId -> TRACKING_MODE_MISMATCH
    await expect(
      fulfillReservation(actor(), store.id, reservation.id, {
        externalReference: `SHIP-${suffix()}`,
        items: [{ variantId: v, quantity: "2" }],
      }),
    ).rejects.toMatchObject({ code: "TRACKING_MODE_MISMATCH" });

    // Ungranted warehouse -> WAREHOUSE_ACCESS_DENIED
    await expect(
      fulfillReservation(actor(), store.id, reservation.id, {
        externalReference: `SHIP-${suffix()}`,
        warehouseId: ungrantedWh.id,
        items: [{ variantId: v, quantity: "2" }],
      }),
    ).rejects.toMatchObject({ code: "WAREHOUSE_ACCESS_DENIED" });

    // Granted warehouse only has 4 on-hand, requesting 5 -> INSUFFICIENT_STOCK
    await expect(
      fulfillReservation(actor(), store.id, reservation.id, {
        externalReference: `SHIP-${suffix()}`,
        warehouseId: grantedWh.id,
        items: [{ variantId: v, quantity: "5" }],
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });

    // Fulfilling 4 from grantedWh succeeds.
    const fulfilled = await fulfillReservation(actor(), store.id, reservation.id, {
      externalReference: `SHIP-${suffix()}`,
      warehouseId: grantedWh.id,
      items: [{ variantId: v, quantity: "4" }],
    });
    expect(fulfilled.result.reservation.status).toBe("PARTIALLY_FULFILLED");
  });

  it("cancels ACTIVE and PARTIALLY_FULFILLED reservations while keeping FULFILLED lines", async () => {
    const { cancelReservation, createReservation, fulfillReservation } = await import(
      "@/modules/reservations/reservations"
    );
    const { getStoreAvailability } = await import("@/modules/reservations/availability");

    const store = await newStore();
    const v1 = await newVariant();
    const v2 = await newVariant();
    await enableInStore(store.id, v1);
    await enableInStore(store.id, v2);
    await openStock(v1, "10.000");
    await openStock(v2, "10.000");

    const { reservation } = await createReservation(actor(), store.id, {
      externalOrderId: `ORD-${suffix()}`,
      items: [
        { variantId: v1, quantity: "3" },
        { variantId: v2, quantity: "4" },
      ],
    });

    await fulfillReservation(actor(), store.id, reservation.id, {
      externalReference: `SHIP-${suffix()}`,
      items: [{ variantId: v1, quantity: "3" }],
    });

    const cancelled = await cancelReservation(actor(), store.id, reservation.id, {
      reasonCode: "PARTIAL_CANCEL",
      note: "Rest of order cancelled",
    });
    expect(cancelled.status).toBe("CANCELLED");

    const line1 = cancelled.items.find((i) => i.variantId === v1)!;
    const line2 = cancelled.items.find((i) => i.variantId === v2)!;
    expect(line1.status).toBe("FULFILLED");
    expect(line1.remainingQuantity).toBe("0.000");
    expect(line2.status).toBe("CANCELLED");
    expect(line2.releasedQuantity).toBe("4.000");
    expect(line2.remainingQuantity).toBe("0.000");

    const avail = await getStoreAvailability(store.id, [v1, v2]);
    expect(avail.data[0]!.available).toBe("7.000");
    expect(avail.data[1]!.available).toBe("10.000");

    // Re-cancelling is rejected.
    await expect(
      cancelReservation(actor(), store.id, reservation.id, {}),
    ).rejects.toMatchObject({ code: "RESERVATION_NOT_ACTIVE" });
  });
});

describe("lazy expiry, tick sweeper, listing & isolation", () => {
  it("commits EXPIRED when fulfill or cancel encounters a due reservation", async () => {
    const {
      cancelReservation,
      createReservation,
      fulfillReservation,
      getReservation,
    } = await import("@/modules/reservations/reservations");

    const store = await newStore({ policy: "AUTOMATIC", ttlSeconds: 120 });
    const v = await newVariant();
    await enableInStore(store.id, v);
    await openStock(v, "10.000");

    const rFulfill = await createReservation(actor(), store.id, {
      externalOrderId: `EXP-F-${suffix()}`,
      items: [{ variantId: v, quantity: "2" }],
    });
    const rCancel = await createReservation(actor(), store.id, {
      externalOrderId: `EXP-C-${suffix()}`,
      items: [{ variantId: v, quantity: "3" }],
    });

    await sql`
      update reservations
         set expires_at = now() - interval '1 minute'
       where id in (${rFulfill.reservation.id}, ${rCancel.reservation.id})
    `;

    // Both fulfill and cancel must throw RESERVATION_EXPIRED AND commit the EXPIRED status.
    await expect(
      fulfillReservation(actor(), store.id, rFulfill.reservation.id, {
        externalReference: `SHIP-${suffix()}`,
        items: [{ variantId: v, quantity: "2" }],
      }),
    ).rejects.toMatchObject({ code: "RESERVATION_EXPIRED" });

    await expect(
      cancelReservation(actor(), store.id, rCancel.reservation.id, {}),
    ).rejects.toMatchObject({ code: "RESERVATION_EXPIRED" });

    expect((await getReservation(store.id, rFulfill.reservation.id)).status).toBe(
      "EXPIRED",
    );
    expect((await getReservation(store.id, rCancel.reservation.id)).status).toBe(
      "EXPIRED",
    );

    const [pool] = await sql<{ reserved_quantity: string }[]>`
      select reserved_quantity::text from stock_pools where variant_id = ${v}
    `;
    expect(Number(pool?.reserved_quantity)).toBe(0);
  });

  it("sweeps due reservations via POST /api/internal/tick and supports list/get/cross-store isolation", async () => {
    const { createReservation, getReservation, listReservations } = await import(
      "@/modules/reservations/reservations"
    );
    const { POST: tickPost } = await import("@/app/api/internal/tick/route");

    const storeA = await newStore({ policy: "AUTOMATIC", ttlSeconds: 60 });
    const storeB = await newStore({ policy: "AUTOMATIC", ttlSeconds: 60 });
    const v = await newVariant();
    await enableInStore(storeA.id, v);
    await enableInStore(storeB.id, v);
    await openStock(v, "20.000");

    const r1 = await createReservation(actor(), storeA.id, {
      externalOrderId: `SWEEP-1-${suffix()}`,
      items: [{ variantId: v, quantity: "2" }],
    });
    const r2 = await createReservation(actor(), storeA.id, {
      externalOrderId: `SWEEP-2-${suffix()}`,
      items: [{ variantId: v, quantity: "3" }],
    });
    const rLive = await createReservation(actor(), storeA.id, {
      externalOrderId: `SWEEP-3-${suffix()}`,
      items: [{ variantId: v, quantity: "4" }],
    });

    await sql`
      update reservations
         set expires_at = now() - interval '10 minutes'
       where id in (${r1.reservation.id}, ${r2.reservation.id})
    `;

    const tickResponse = await tickPost(
      new Request("http://localhost/api/internal/tick", {
        method: "POST",
        headers: {
          authorization: `Bearer ${process.env.CRON_SECRET}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ categories: ["expiries"] }),
      }),
    );
    expect(tickResponse.status).toBe(200);
    const tickBody = (await tickResponse.json()) as {
      processed: number;
      failed: number;
    };
    expect(tickBody.processed).toBeGreaterThanOrEqual(2);
    expect(tickBody.failed).toBe(0);

    expect((await getReservation(storeA.id, r1.reservation.id)).status).toBe("EXPIRED");
    expect((await getReservation(storeA.id, r2.reservation.id)).status).toBe("EXPIRED");
    expect((await getReservation(storeA.id, rLive.reservation.id)).status).toBe("ACTIVE");

    // Cross-store isolation: storeB cannot see storeA's reservation.
    await expect(
      getReservation(storeB.id, rLive.reservation.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Pagination + filtering.
    const page1 = await listReservations(storeA.id, { limit: 2 });
    expect(page1.data).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await listReservations(storeA.id, {
      limit: 2,
      cursor: page1.nextCursor!,
    });
    expect(page2.data).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();

    const filtered = await listReservations(storeA.id, {
      limit: 25,
      status: "ACTIVE",
    });
    expect(filtered.data.map((r) => r.id)).toEqual([rLive.reservation.id]);
  });

  it("produces zero reconciliation drift across all Phase 5 operations", async () => {
    expect(await driftFor(touchedVariants)).toEqual([]);
  });
});
