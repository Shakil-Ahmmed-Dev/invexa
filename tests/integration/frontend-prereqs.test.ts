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

beforeAll(async () => {
  database = await startTestDatabase();
  await migrateDatabase(database.url);
  sql = connect(database.url);

  process.env.DATABASE_URL = database.url;
  process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-value-32chars";
  process.env.APP_URL ??= "http://localhost:3000";
}, 180_000);

afterAll(async () => {
  await closeDb();
  await sql?.end({ timeout: 5 });
  await database?.stop();
});

describe("Phase 11A prerequisite backend services", () => {
  it("searches variants by SKU/product and aggregates stock balances", async () => {
    const { createUnit } = await import("@/modules/catalog/units");
    const { createProduct, createVariant, searchVariants } = await import(
      "@/modules/catalog/products"
    );
    const { postStockAdjustment } = await import("@/modules/inventory/stock");
    const { listStockBalances } = await import("@/modules/inventory/balances");

    const unitCode = `PCS${randomUUID().slice(0, 4).toUpperCase()}`;
    await createUnit({
      code: unitCode,
      name: "Pieces",
      dimension: "COUNT",
    });

    const product = await createProduct({
      name: "Jasmine Rice 5kg",
      slug: `jasmine-rice-${randomUUID().slice(0, 8)}`,
      measurementDimension: "COUNT",
      status: "ACTIVE",
    });

    const sku = `JASM-${randomUUID().slice(0, 6).toUpperCase()}`;
    const variant = await createVariant(product.id, {
      sku,
      barcode: `880${randomUUID().slice(0, 8)}`,
      baseUnitCode: unitCode,
    });

    const searchRes = await searchVariants({ q: sku, limit: 25 });
    expect(searchRes.data.some((item) => item.id === variant.id)).toBe(true);
    expect(searchRes.data[0]?.productName).toBe("Jasmine Rice 5kg");

    await postStockAdjustment(
      { userId: "admin-1", requestId: "req-1" },
      {
        variantId: variant.id,
        movementType: "OPENING",
        quantityDelta: "42.500",
      },
    );

    const balances = await listStockBalances({ q: sku, limit: 25 });
    const row = balances.data.find((b) => b.variantId === variant.id);
    expect(row).toBeDefined();
    expect(row?.trackingMode).toBe("CENTRAL");
    expect(row?.onHand).toBe("42.500");
    expect(row?.available).toBe("42.500");
  });

  it("creates, lists, and updates staff users while protecting the last OWNER", async () => {
    const { createUser, listUsers, updateUser } = await import(
      "@/modules/users/users"
    );

    const ownerEmail = `owner-${randomUUID().slice(0, 6)}@invexa.example`;
    const staffEmail = `staff-${randomUUID().slice(0, 6)}@invexa.example`;

    const owner = await createUser(
      { userId: "seed", requestId: "req-owner" },
      {
        name: "Primary Owner",
        email: ownerEmail,
        password: "OwnerPassword123!",
        role: "OWNER",
        mustChangePassword: true,
      },
    );
    expect(owner.role).toBe("OWNER");
    expect(owner.mustChangePassword).toBe(true);

    const staff = await createUser(
      { userId: owner.id, requestId: "req-staff" },
      {
        name: "Store Staff",
        email: staffEmail,
        password: "StaffPassword123!",
        role: "VIEWER",
        mustChangePassword: true,
      },
    );

    const listed = await listUsers({ q: staffEmail, limit: 25 });
    expect(listed.data.map((u) => u.id)).toContain(staff.id);

    const promoted = await updateUser(
      { userId: owner.id, requestId: "req-promote" },
      staff.id,
      { role: "STORE_MANAGER", mustChangePassword: false },
    );
    expect(promoted.role).toBe("STORE_MANAGER");
    expect(promoted.mustChangePassword).toBe(false);

    await expect(
      updateUser(
        { userId: owner.id, requestId: "req-demote-owner" },
        owner.id,
        { role: "ADMIN" },
      ),
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
  });
});
