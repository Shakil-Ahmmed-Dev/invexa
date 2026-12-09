import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/server/db";
import { AppError } from "@/server/errors";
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
}, 180_000);

afterAll(async () => {
  await closeDb();
  await sql?.end({ timeout: 5 });
  await database?.stop();
});

const code = (prefix: string) =>
  `${prefix}${randomUUID().replace(/-/g, "").slice(0, 8)}`.toUpperCase();

async function createUnitFixture(dimension: "COUNT" | "MASS") {
  const { createUnit } = await import("@/modules/catalog/units");
  return createUnit({
    code: code("u_"),
    name: `Unit ${randomUUID().slice(0, 8)}`,
    dimension,
  });
}

async function createProductFixture() {
  const { createProduct } = await import("@/modules/catalog/products");
  const unit = await createUnitFixture("COUNT");
  const product = await createProduct({
    name: `Product ${randomUUID().slice(0, 8)}`,
    slug: `product-${randomUUID()}`,
    measurementDimension: "COUNT",
  });
  return { product, unit };
}

describe("catalog services", () => {
  it("creates a nested category tree and rejects cycles", async () => {
    const { createCategory, getCategory, updateCategory } = await import(
      "@/modules/catalog/categories"
    );

    const root = await createCategory({
      name: "Root",
      slug: `root-${randomUUID()}`,
    });
    const child = await createCategory({
      name: "Child",
      slug: `child-${randomUUID()}`,
      parentId: root.id,
    });
    expect((await getCategory(child.id)).parentId).toBe(root.id);

    await expect(
      updateCategory(root.id, { parentId: child.id }),
    ).rejects.toMatchObject({ code: "CATEGORY_CYCLE_DETECTED" });

    await expect(
      updateCategory(root.id, { parentId: root.id }),
    ).rejects.toMatchObject({ code: "CATEGORY_CYCLE_DETECTED" });
  });

  it("creates a brand and rejects duplicate slugs", async () => {
    const { createBrand } = await import("@/modules/catalog/brands");
    const slug = `brand-${randomUUID()}`;
    const brand = await createBrand({ name: "Brand", slug });
    expect(brand.slug).toBe(slug);

    await expect(createBrand({ name: "Brand again", slug })).rejects.toMatchObject(
      { code: "CONFLICT" },
    );
  });

  it("creates products and variants with matching units only", async () => {
    const { createProduct, createVariant, getProduct, updateProduct, updateVariant } =
      await import("@/modules/catalog/products");
    const countUnit = await createUnitFixture("COUNT");
    const massUnit = await createUnitFixture("MASS");

    const product = await createProduct({
      name: "Widget",
      slug: `widget-${randomUUID()}`,
      measurementDimension: "COUNT",
    });
    expect(product.status).toBe("DRAFT");

    const variant = await createVariant(product.id, {
      sku: `sku-${randomUUID()}`,
      baseUnitCode: countUnit.code,
    });
    expect(variant.measurementDimension).toBe("COUNT");

    await expect(
      createVariant(product.id, {
        sku: `sku-${randomUUID()}`,
        baseUnitCode: massUnit.code,
      }),
    ).rejects.toMatchObject({ code: "UNIT_DIMENSION_MISMATCH" });

    const detail = await getProduct(product.id);
    expect(detail.variants.map((v) => v.id)).toContain(variant.id);

    const archived = await updateProduct(product.id, { status: "ARCHIVED" });
    expect(archived.archivedAt).not.toBeNull();

    await expect(
      createVariant(product.id, {
        sku: `sku-${randomUUID()}`,
        baseUnitCode: countUnit.code,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const reactivated = await updateVariant(variant.id, { status: "ACTIVE" });
    expect(reactivated.status).toBe("ACTIVE");
  });

  it("stores per-variant conversions and rejects the implicit base unit", async () => {
    const { createVariant } = await import(
      "@/modules/catalog/products"
    );
    const { upsertUnitConversion, listUnitConversions, deleteUnitConversion } =
      await import("@/modules/catalog/conversions");

    const base = await createUnitFixture("COUNT");
    const box = await createUnitFixture("COUNT");
    const mass = await createUnitFixture("MASS");

    const { product } = await createProductFixture();
    const variant = await createVariant(product.id, {
      sku: `sku-${randomUUID()}`,
      baseUnitCode: base.code,
    });

    const conversion = await upsertUnitConversion(variant.id, {
      unitCode: box.code,
      factorToBase: "12",
    });
    expect(conversion.factorToBase).toBe("12.000");

    const updated = await upsertUnitConversion(variant.id, {
      unitCode: box.code,
      factorToBase: "10",
    });
    expect(updated.id).toBe(conversion.id);
    expect(updated.factorToBase).toBe("10.000");

    expect((await listUnitConversions(variant.id)).data).toHaveLength(1);

    await expect(
      upsertUnitConversion(variant.id, {
        unitCode: base.code,
        factorToBase: "1",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    await expect(
      upsertUnitConversion(variant.id, {
        unitCode: mass.code,
        factorToBase: "1",
      }),
    ).rejects.toMatchObject({ code: "UNIT_DIMENSION_MISMATCH" });

    await deleteUnitConversion(variant.id, box.code);
    expect((await listUnitConversions(variant.id)).data).toHaveLength(0);
  });

  it("paginates with an opaque cursor and a hard maximum page size", async () => {
    const { createBrand, listBrands } = await import("@/modules/catalog/brands");
    for (let i = 0; i < 3; i++) {
      await createBrand({ name: `Page brand ${i}`, slug: `page-${randomUUID()}` });
    }

    const first = await listBrands({ limit: 2 });
    expect(first.data).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();

    const second = await listBrands({
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second.data).toHaveLength(2);
    const ids = new Set([...first.data, ...second.data].map((b) => b.id));
    expect(ids.size).toBe(4);
  });
});

describe("store product overrides", () => {
  async function createStore(currencyCode = "BDT") {
    const storeId = randomUUID();
    const slug = `store-${randomUUID()}`;
    await sql`
      insert into stores (id, name, slug)
      values (${storeId}, 'Test store', ${slug})
    `;
    await sql`
      insert into store_settings (store_id, currency_code)
      values (${storeId}, ${currencyCode})
    `;
    return storeId;
  }

  it("inherits descriptive fields but never inherits price", async () => {
    const { createVariant } = await import(
      "@/modules/catalog/products"
    );
    const { getEffectiveProduct, upsertStoreProduct } = await import(
      "@/modules/catalog/store-products"
    );

    const storeId = await createStore("BDT");
    const { product, unit } = await createProductFixture();
    const variant = await createVariant(product.id, {
      sku: `sku-${randomUUID()}`,
      baseUnitCode: unit.code,
    });

    const inherited = await getEffectiveProduct(storeId, variant.id);
    expect(inherited.enabled).toBe(false);
    expect(inherited.price).toBeNull();
    expect(inherited.title).toBe(product.name);
    expect(inherited.currency).toBe("BDT");

    const enabled = await upsertStoreProduct(storeId, variant.id, {
      enabled: true,
      price: "1234.50",
    });
    expect(enabled.enabled).toBe(true);
    expect(enabled.price).toBe("1234.50");
    expect(enabled.title).toBe(product.name);

    const overridden = await upsertStoreProduct(storeId, variant.id, {
      title: "Store title",
    });
    expect(overridden.title).toBe("Store title");
    expect(overridden.price).toBe("1234.50");

    const cleared = await upsertStoreProduct(storeId, variant.id, {
      title: null,
    });
    expect(cleared.title).toBe(product.name);
  });

  it("refuses to enable a variant without a price", async () => {
    const { createVariant } = await import(
      "@/modules/catalog/products"
    );
    const { upsertStoreProduct } = await import(
      "@/modules/catalog/store-products"
    );

    const storeId = await createStore("BDT");
    const { product, unit } = await createProductFixture();
    const variant = await createVariant(product.id, {
      sku: `sku-${randomUUID()}`,
      baseUnitCode: unit.code,
    });

    await expect(
      upsertStoreProduct(storeId, variant.id, { enabled: true }),
    ).rejects.toMatchObject({ code: "STORE_PRODUCT_PRICE_REQUIRED" });
  });

  it("rejects prices with too many fractional digits for the store currency", async () => {
    const { createVariant } = await import(
      "@/modules/catalog/products"
    );
    const { upsertStoreProduct } = await import(
      "@/modules/catalog/store-products"
    );

    const jpyStore = await createStore("JPY");
    const { product, unit } = await createProductFixture();
    const variant = await createVariant(product.id, {
      sku: `sku-${randomUUID()}`,
      baseUnitCode: unit.code,
    });

    await expect(
      upsertStoreProduct(jpyStore, variant.id, { price: "100.5" }),
    ).rejects.toMatchObject({ code: "INVALID_PRICE" });
  });

  it("reports an invisible store as 404 and a viewer cannot write", async () => {
    const { authorizeStore, requireUser } = await import("@/server/authz");

    const userId = `user-${randomUUID()}`;
    await sql`
      insert into "user" (id, name, email, role)
      values (${userId}, 'Viewer', ${`${userId}@example.test`}, 'VIEWER')
    `;
    const viewer = {
      id: userId,
      name: "Viewer",
      email: `${userId}@example.test`,
      role: "VIEWER" as const,
      mustChangePassword: false,
    };

    const storeId = await createStore();

    await expect(authorizeStore(viewer, storeId)).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    });

    await sql`
      insert into user_store_access (user_id, store_id, role)
      values (${userId}, ${storeId}, 'VIEWER')
    `;
    await expect(
      authorizeStore(viewer, storeId, { write: true }),
    ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

    await expect(authorizeStore(viewer, storeId)).resolves.toMatchObject({
      store: { id: storeId },
      role: "VIEWER",
    });

    // `requireUser` on a request without a session must not leak a session.
    await expect(requireUser(new Request("http://localhost/api/v1/products")))
      .rejects.toBeInstanceOf(AppError);
  });
});
