import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/server/db";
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
const actor = () => ({ userId: adminId, requestId: `req-${suffix()}` });

async function newVariant(): Promise<string> {
  const { createUnit } = await import("@/modules/catalog/units");
  const { createProduct, createVariant } = await import("@/modules/catalog/products");
  const unit = await createUnit({
    code: `U_${suffix()}`.toUpperCase(),
    name: `Unit ${suffix()}`,
    dimension: "COUNT",
  });
  const product = await createProduct({
    name: `Product ${suffix()}`,
    slug: `product-${suffix()}`,
    measurementDimension: "COUNT",
  });
  const variant = await createVariant(product.id, {
    sku: `SKU-${suffix()}`,
    baseUnitCode: unit.code,
  });
  return variant.id;
}

async function newWarehouse(): Promise<string> {
  const { createWarehouse } = await import("@/modules/stores/warehouses");
  const warehouse = await createWarehouse(actor(), {
    name: `Warehouse ${suffix()}`,
    code: `WH-${suffix()}`.toUpperCase(),
  });
  return warehouse.id;
}

async function adjust(
  variantId: string,
  movementType: "OPENING" | "ADJUSTMENT" | "WRITE_OFF" | "CORRECTION",
  quantityDelta: string,
  warehouseId?: string,
) {
  const { postStockAdjustment } = await import("@/modules/inventory/stock");
  return postStockAdjustment(actor(), {
    variantId,
    movementType,
    quantityDelta,
    ...(warehouseId ? { warehouseId } : {}),
  });
}

async function stock(variantId: string) {
  const { getVariantStock } = await import("@/modules/inventory/stock");
  return getVariantStock(variantId);
}

/** Drift for the given variants only; other tests share the database. */
async function driftFor(variantIds: string[]) {
  const { reconcileInventory } = await import("@/modules/inventory/reconciliation");
  const drift = [];
  let cursor: string | undefined;
  do {
    const report = await reconcileInventory({ limit: 500, cursor });
    drift.push(...report.drift.filter((row) => variantIds.includes(row.variantId)));
    cursor = report.nextCursor ?? undefined;
  } while (cursor);
  return drift;
}

describe("central stock", () => {
  it("records movements and keeps the pool consistent with the ledger", async () => {
    const variantId = await newVariant();

    const empty = await stock(variantId);
    expect(empty).toMatchObject({ trackingMode: "CENTRAL", onHand: "0.000", updatedAt: null });

    const opening = await adjust(variantId, "OPENING", "10.5");
    expect(opening).toMatchObject({
      quantityBefore: "0.000",
      quantityDelta: "10.500",
      quantityAfter: "10.500",
      warehouseId: null,
    });
    await adjust(variantId, "WRITE_OFF", "-0.5");

    expect(await stock(variantId)).toMatchObject({
      onHand: "10.000",
      reserved: "0.000",
      available: "10.000",
    });
    expect(await driftFor([variantId])).toEqual([]);

    const audit = await sql<{ action: string }[]>`
      select action from audit_log where entity_id = ${opening.id}
    `;
    expect(audit.map((row) => row.action)).toEqual(["stock.adjusted"]);
  });

  it("rejects outflows below zero or below reserved, and warehouse ids", async () => {
    const variantId = await newVariant();
    await adjust(variantId, "OPENING", "5");

    await expect(adjust(variantId, "ADJUSTMENT", "-6")).rejects.toMatchObject({
      code: "INSUFFICIENT_STOCK",
    });

    await sql`update stock_pools set reserved_quantity = 4 where variant_id = ${variantId}`;
    await expect(adjust(variantId, "ADJUSTMENT", "-2")).rejects.toMatchObject({
      code: "INSUFFICIENT_STOCK",
    });
    await sql`update stock_pools set reserved_quantity = 0 where variant_id = ${variantId}`;

    await expect(
      adjust(variantId, "ADJUSTMENT", "1", await newWarehouse()),
    ).rejects.toMatchObject({ code: "TRACKING_MODE_MISMATCH" });
  });

  it("rejects totals beyond NUMERIC(18,3)", async () => {
    const variantId = await newVariant();
    await adjust(variantId, "OPENING", "999999999999999");
    await expect(adjust(variantId, "ADJUSTMENT", "1")).rejects.toMatchObject({
      code: "QUANTITY_OUT_OF_RANGE",
    });
  });

  it("serialises concurrent outflows on the pool lock", async () => {
    const variantId = await newVariant();
    await adjust(variantId, "OPENING", "10");

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => adjust(variantId, "ADJUSTMENT", "-3")),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(3);
    expect((await stock(variantId)).onHand).toBe("1.000");
    expect(await driftFor([variantId])).toEqual([]);
  });
});

describe("warehouse stock", () => {
  async function warehouseVariant(initial: string) {
    const { setTrackingMode } = await import("@/modules/inventory/stock");
    const variantId = await newVariant();
    const main = await newWarehouse();
    await adjust(variantId, "OPENING", initial);
    const result = await setTrackingMode(actor(), variantId, {
      trackingMode: "WAREHOUSE",
      warehouseId: main,
    });
    return { variantId, main, result };
  }

  it("migrates central on-hand into a warehouse and locks the mode", async () => {
    const { setTrackingMode } = await import("@/modules/inventory/stock");
    const { variantId, main, result } = await warehouseVariant("7");

    expect(result).toMatchObject({ trackingMode: "WAREHOUSE", onHand: "7.000" });
    expect(result.warehouses).toEqual([
      expect.objectContaining({ warehouseId: main, onHand: "7.000" }),
    ]);

    const [pool] = await sql<{ on_hand_quantity: string | null }[]>`
      select on_hand_quantity from stock_pools where variant_id = ${variantId}
    `;
    expect(pool!.on_hand_quantity).toBeNull();
    expect(await driftFor([variantId])).toEqual([]);

    await expect(
      setTrackingMode(actor(), variantId, { trackingMode: "CENTRAL" }),
    ).rejects.toMatchObject({ code: "TRACKING_MODE_LOCKED" });
  });

  it("requires a destination warehouse when central stock exists", async () => {
    const { setTrackingMode } = await import("@/modules/inventory/stock");
    const variantId = await newVariant();
    await adjust(variantId, "OPENING", "1");
    await expect(
      setTrackingMode(actor(), variantId, { trackingMode: "WAREHOUSE" }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("requires a warehouse id and keeps per-warehouse balances", async () => {
    const { variantId, main } = await warehouseVariant("3");

    await expect(adjust(variantId, "ADJUSTMENT", "1")).rejects.toMatchObject({
      code: "TRACKING_MODE_MISMATCH",
    });
    await expect(adjust(variantId, "ADJUSTMENT", "-4", main)).rejects.toMatchObject({
      code: "INSUFFICIENT_STOCK",
    });

    const second = await newWarehouse();
    await adjust(variantId, "ADJUSTMENT", "2", second);
    expect((await stock(variantId)).onHand).toBe("5.000");
    expect(await driftFor([variantId])).toEqual([]);
  });

  it("transfers between warehouses with paired movements", async () => {
    const { createWarehouseTransfer, listWarehouseTransfers } = await import(
      "@/modules/inventory/transfers"
    );
    const { variantId, main } = await warehouseVariant("10");
    const second = await newWarehouse();
    const reference = `TR-${suffix()}`;

    const transfer = await createWarehouseTransfer(actor(), {
      variantId,
      fromWarehouseId: main,
      toWarehouseId: second,
      quantity: "4",
      reference,
    });
    expect(transfer).toMatchObject({ status: "COMPLETED", quantity: "4.000" });

    const after = await stock(variantId);
    expect(after.onHand).toBe("10.000");
    const balances = Object.fromEntries(after.warehouses.map((w) => [w.warehouseId, w.onHand]));
    expect(balances).toEqual({ [main]: "6.000", [second]: "4.000" });

    const movements = await sql<{ movement_type: string; quantity_delta: string }[]>`
      select movement_type, quantity_delta::text from stock_movements
      where source_type = 'warehouse_transfer' and source_id = ${transfer.id}
      order by movement_type
    `;
    // Enum ordering follows declaration order: TRANSFER_OUT before TRANSFER_IN.
    expect(movements).toEqual([
      { movement_type: "TRANSFER_OUT", quantity_delta: "-4.000" },
      { movement_type: "TRANSFER_IN", quantity_delta: "4.000" },
    ]);

    await expect(
      createWarehouseTransfer(actor(), {
        variantId,
        fromWarehouseId: main,
        toWarehouseId: second,
        quantity: "1",
        reference,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      createWarehouseTransfer(actor(), {
        variantId,
        fromWarehouseId: second,
        toWarehouseId: main,
        quantity: "5",
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });

    const page = await listWarehouseTransfers({ limit: 25, warehouseId: second });
    expect(page.data.map((row) => row.id)).toContain(transfer.id);
    expect(await driftFor([variantId])).toEqual([]);
  });

  it("rejects transfers for CENTRAL variants and into archived warehouses", async () => {
    const { createWarehouseTransfer } = await import("@/modules/inventory/transfers");
    const { updateWarehouse } = await import("@/modules/stores/warehouses");

    const central = await newVariant();
    await expect(
      createWarehouseTransfer(actor(), {
        variantId: central,
        fromWarehouseId: await newWarehouse(),
        toWarehouseId: await newWarehouse(),
        quantity: "1",
      }),
    ).rejects.toMatchObject({ code: "TRACKING_MODE_MISMATCH" });

    const { variantId, main } = await warehouseVariant("2");
    const archived = await newWarehouse();
    await updateWarehouse(actor(), archived, { status: "ARCHIVED" });
    await expect(
      createWarehouseTransfer(actor(), {
        variantId,
        fromWarehouseId: main,
        toWarehouseId: archived,
        quantity: "1",
      }),
    ).rejects.toMatchObject({ code: "WAREHOUSE_ARCHIVED" });
  });
});

describe("reconciliation", () => {
  it("reports drift without correcting it", async () => {
    const { variantId, main } = await warehouseVariant();
    const central = await newVariant();
    await adjust(central, "OPENING", "5");

    // Simulate projection corruption that bypassed the services.
    await sql`update stock_pools set on_hand_quantity = 6 where variant_id = ${central}`;
    await sql`
      update warehouse_stock set on_hand_quantity = 1
      where variant_id = ${variantId} and warehouse_id = ${main}
    `;
    await sql`update stock_pools set reserved_quantity = 2 where variant_id = ${variantId}`;

    const drift = await driftFor([central, variantId]);
    expect(drift).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "POOL_ON_HAND",
          variantId: central,
          expected: "5.000",
          actual: "6.000",
        }),
        expect.objectContaining({
          kind: "WAREHOUSE_ON_HAND",
          variantId,
          warehouseId: main,
          expected: "3.000",
          actual: "1.000",
        }),
        expect.objectContaining({ kind: "RESERVED", variantId, expected: "0.000" }),
        expect.objectContaining({ kind: "RESERVED_EXCEEDS_ON_HAND", variantId }),
      ]),
    );

    // Report-only: projections are untouched.
    expect((await stock(central)).onHand).toBe("6.000");
  });

  it("rejects malformed cursors", async () => {
    const { reconcileInventory } = await import("@/modules/inventory/reconciliation");
    await expect(reconcileInventory({ limit: 10, cursor: "nope" })).rejects.toMatchObject({
      code: "INVALID_CURSOR",
    });
  });

  async function warehouseVariant() {
    const { setTrackingMode } = await import("@/modules/inventory/stock");
    const variantId = await newVariant();
    const main = await newWarehouse();
    await adjust(variantId, "OPENING", "3");
    await setTrackingMode(actor(), variantId, { trackingMode: "WAREHOUSE", warehouseId: main });
    return { variantId, main };
  }
});
