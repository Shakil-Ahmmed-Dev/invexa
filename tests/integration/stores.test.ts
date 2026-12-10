import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/server/db";
import type { SessionUser } from "@/server/authz";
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

const suffix = () => randomUUID().replace(/-/g, "").slice(0, 10);

async function createUser(role: SessionUser["role"]): Promise<SessionUser> {
  const id = `user-${randomUUID()}`;
  const email = `${id}@example.test`;
  await sql`
    insert into "user" (id, name, email, role)
    values (${id}, ${`User ${role}`}, ${email}, ${role})
  `;
  return { id, name: `User ${role}`, email, role, mustChangePassword: false };
}

let adminCache: SessionUser | undefined;
async function admin(): Promise<SessionUser> {
  adminCache ??= await createUser("ADMIN");
  return adminCache;
}

async function adminActor() {
  const user = await admin();
  return { userId: user.id, requestId: `req-${suffix()}`, role: user.role };
}

async function newStore(settings: Record<string, unknown> = {}) {
  const { createStore } = await import("@/modules/stores/stores");
  return createStore(await adminActor(), {
    name: `Store ${suffix()}`,
    slug: `store-${suffix()}`,
    settings,
  });
}

async function newWarehouse() {
  const { createWarehouse } = await import("@/modules/stores/warehouses");
  return createWarehouse(await adminActor(), {
    name: `Warehouse ${suffix()}`,
    code: `WH-${suffix()}`.toUpperCase(),
  });
}

async function auditActions(entityId: string): Promise<string[]> {
  const rows = await sql<{ action: string }[]>`
    select action from audit_log where entity_id = ${entityId} order by created_at, id
  `;
  return rows.map((row) => row.action);
}

describe("stores", () => {
  it("creates a store with default settings and audits it", async () => {
    const store = await newStore();
    expect(store.status).toBe("ACTIVE");
    expect(store.role).toBe("ADMIN");
    expect(store.settings).toMatchObject({
      reservationPolicyType: "MANUAL",
      automaticReservationTtlSeconds: 3600,
      currencyCode: "BDT",
      timezone: "Asia/Dhaka",
    });
    expect(await auditActions(store.id)).toEqual(["store.created"]);
  });

  it("rejects duplicate slugs and the HYBRID policy", async () => {
    const { createStore } = await import("@/modules/stores/stores");
    const store = await newStore();

    await expect(
      createStore(await adminActor(), { name: "Dup", slug: store.slug }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await expect(
      createStore(await adminActor(), {
        name: "Hybrid",
        slug: `hybrid-${suffix()}`,
        settings: { reservationPolicyType: "HYBRID" },
      }),
    ).rejects.toMatchObject({ code: "RESERVATION_POLICY_UNSUPPORTED" });
  });

  it("archives and unarchives, blocking changes while archived", async () => {
    const { updateStore, updateStoreSettings } = await import(
      "@/modules/stores/stores"
    );
    const actor = await adminActor();
    const store = await newStore();

    const archived = await updateStore(actor, store.id, { status: "ARCHIVED" });
    expect(archived.status).toBe("ARCHIVED");
    expect(archived.archivedAt).not.toBeNull();
    expect(archived.archivedBy).toBe(actor.userId);

    await expect(
      updateStore(actor, store.id, { name: "Renamed" }),
    ).rejects.toMatchObject({ code: "STORE_ARCHIVED" });
    await expect(
      updateStoreSettings(actor, store.id, { timezone: "UTC" }),
    ).rejects.toMatchObject({ code: "STORE_ARCHIVED" });

    const restored = await updateStore(actor, store.id, {
      status: "ACTIVE",
      name: "Renamed",
    });
    expect(restored).toMatchObject({
      status: "ACTIVE",
      name: "Renamed",
      archivedAt: null,
      archivedBy: null,
    });
    expect(await auditActions(store.id)).toEqual([
      "store.created",
      "store.archived",
      "store.unarchived",
    ]);
  });

  it("lists only stores the user can access", async () => {
    const { listStores } = await import("@/modules/stores/stores");
    const { upsertStoreMember } = await import("@/modules/stores/members");
    const viewer = await createUser("VIEWER");
    const visible = await newStore();
    const hidden = await newStore();

    await upsertStoreMember(await adminActor(), visible.id, viewer.id, "VIEWER");

    const page = await listStores(viewer, { limit: 100 });
    const ids = page.data.map((store) => store.id);
    expect(ids).toEqual([visible.id]);
    expect(page.data[0]!.role).toBe("VIEWER");

    const adminPage = await listStores(await admin(), { limit: 100 });
    expect(adminPage.data.map((store) => store.id)).toEqual(
      expect.arrayContaining([visible.id, hidden.id]),
    );
  });
});

describe("store settings", () => {
  it("updates settings and audits before/after", async () => {
    const { updateStoreSettings } = await import("@/modules/stores/stores");
    const store = await newStore();

    const updated = await updateStoreSettings(await adminActor(), store.id, {
      reservationPolicyType: "AUTOMATIC",
      automaticReservationTtlSeconds: 1800,
      timezone: "UTC",
    });
    expect(updated).toMatchObject({
      reservationPolicyType: "AUTOMATIC",
      automaticReservationTtlSeconds: 1800,
      timezone: "UTC",
    });

    const [audit] = await sql<{ before: { timezone: string }; after: { timezone: string } }[]>`
      select before, after from audit_log
      where entity_type = 'store_settings' and entity_id = ${store.id}
    `;
    expect(audit!.before.timezone).toBe("Asia/Dhaka");
    expect(audit!.after.timezone).toBe("UTC");
  });

  it("creates missing settings for a store that predates them", async () => {
    const { updateStoreSettings, getStore } = await import("@/modules/stores/stores");
    const storeId = randomUUID();
    await sql`insert into stores (id, name, slug) values (${storeId}, 'Legacy', ${`legacy-${suffix()}`})`;
    expect((await getStore(storeId, "ADMIN")).settings).toBeNull();

    const settings = await updateStoreSettings(await adminActor(), storeId, {
      currencyCode: "USD",
    });
    expect(settings.currencyCode).toBe("USD");
  });

  it("allows a currency change only while no product is priced", async () => {
    const { updateStoreSettings } = await import("@/modules/stores/stores");
    const { upsertStoreProduct } = await import("@/modules/catalog/store-products");
    const { createUnit } = await import("@/modules/catalog/units");
    const { createProduct, createVariant } = await import("@/modules/catalog/products");

    const actor = await adminActor();
    const store = await newStore();

    expect(
      (await updateStoreSettings(actor, store.id, { currencyCode: "USD" })).currencyCode,
    ).toBe("USD");

    const unit = await createUnit({
      code: `U_${suffix()}`.toUpperCase(),
      name: "Piece",
      dimension: "COUNT",
    });
    const product = await createProduct({
      name: "Priced",
      slug: `priced-${suffix()}`,
      measurementDimension: "COUNT",
    });
    const variant = await createVariant(product.id, {
      sku: `sku-${suffix()}`,
      baseUnitCode: unit.code,
    });
    await upsertStoreProduct(store.id, variant.id, { price: "10.00" });

    await expect(
      updateStoreSettings(actor, store.id, { currencyCode: "EUR" }),
    ).rejects.toMatchObject({ code: "STORE_REPRICING_REQUIRED" });

    // Re-sending the current currency is not a change.
    await expect(
      updateStoreSettings(actor, store.id, { currencyCode: "USD" }),
    ).resolves.toMatchObject({ currencyCode: "USD" });

    await upsertStoreProduct(store.id, variant.id, { price: null });
    expect(
      (await updateStoreSettings(actor, store.id, { currencyCode: "EUR" })).currencyCode,
    ).toBe("EUR");
  });
});

describe("warehouses and store access", () => {
  it("creates warehouses with unique codes", async () => {
    const { createWarehouse } = await import("@/modules/stores/warehouses");
    const warehouse = await newWarehouse();
    expect(warehouse.status).toBe("ACTIVE");

    await expect(
      createWarehouse(await adminActor(), { name: "Dup", code: warehouse.code }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("grants access, keeps a single default and orders by priority", async () => {
    const { grantStoreWarehouse, listStoreWarehouses } = await import(
      "@/modules/stores/warehouses"
    );
    const actor = await adminActor();
    const store = await newStore();
    const first = await newWarehouse();
    const second = await newWarehouse();

    await grantStoreWarehouse(actor, store.id, first.id, { isDefault: true, priority: 5 });
    await grantStoreWarehouse(actor, store.id, second.id, { priority: 1 });

    let list = await listStoreWarehouses(store.id);
    expect(list.data.map((row) => row.warehouseId)).toEqual([first.id, second.id]);

    await grantStoreWarehouse(actor, store.id, second.id, { isDefault: true });
    list = await listStoreWarehouses(store.id);
    expect(list.data.filter((row) => row.isDefault).map((row) => row.warehouseId)).toEqual([
      second.id,
    ]);
    // Updating the default keeps the previously stored priority.
    expect(list.data.find((row) => row.warehouseId === second.id)!.priority).toBe(1);
  });

  it("soft-revokes access and enforces it for fulfillment", async () => {
    const {
      assertStoreWarehouseAccess,
      grantStoreWarehouse,
      listStoreWarehouses,
      revokeStoreWarehouse,
    } = await import("@/modules/stores/warehouses");
    const { getDb } = await import("@/server/db");
    const actor = await adminActor();
    const store = await newStore();
    const warehouse = await newWarehouse();
    const other = await newWarehouse();

    await grantStoreWarehouse(actor, store.id, warehouse.id, { isDefault: true });
    await expect(
      assertStoreWarehouseAccess(getDb(), store.id, warehouse.id),
    ).resolves.toBeUndefined();
    await expect(
      assertStoreWarehouseAccess(getDb(), store.id, other.id),
    ).rejects.toMatchObject({ code: "WAREHOUSE_ACCESS_DENIED" });

    await revokeStoreWarehouse(actor, store.id, warehouse.id);
    expect((await listStoreWarehouses(store.id)).data).toHaveLength(0);
    const history = await listStoreWarehouses(store.id, { includeRevoked: true });
    expect(history.data[0]).toMatchObject({ isDefault: false });
    expect(history.data[0]!.revokedAt).not.toBeNull();

    await expect(
      assertStoreWarehouseAccess(getDb(), store.id, warehouse.id),
    ).rejects.toMatchObject({ code: "WAREHOUSE_ACCESS_DENIED" });
    await expect(
      revokeStoreWarehouse(actor, store.id, warehouse.id),
    ).rejects.toMatchObject({ status: 404 });

    // Re-granting restores access.
    const regranted = await grantStoreWarehouse(actor, store.id, warehouse.id, {});
    expect(regranted.revokedAt).toBeNull();
  });

  it("refuses grants on archived stores or warehouses", async () => {
    const { grantStoreWarehouse, updateWarehouse } = await import(
      "@/modules/stores/warehouses"
    );
    const { updateStore } = await import("@/modules/stores/stores");
    const actor = await adminActor();

    const archivedStore = await newStore();
    await updateStore(actor, archivedStore.id, { status: "ARCHIVED" });
    const warehouse = await newWarehouse();
    await expect(
      grantStoreWarehouse(actor, archivedStore.id, warehouse.id, {}),
    ).rejects.toMatchObject({ code: "STORE_ARCHIVED" });

    const store = await newStore();
    const archivedWarehouse = await newWarehouse();
    await updateWarehouse(actor, archivedWarehouse.id, { status: "ARCHIVED" });
    await expect(
      grantStoreWarehouse(actor, store.id, archivedWarehouse.id, {}),
    ).rejects.toMatchObject({ code: "WAREHOUSE_ARCHIVED" });
  });

  it("archiving a warehouse revokes grants and is blocked by on-hand stock", async () => {
    const {
      assertStoreWarehouseAccess,
      grantStoreWarehouse,
      updateWarehouse,
    } = await import("@/modules/stores/warehouses");
    const { createUnit } = await import("@/modules/catalog/units");
    const { createProduct, createVariant } = await import("@/modules/catalog/products");
    const { getDb } = await import("@/server/db");
    const actor = await adminActor();

    const store = await newStore();
    const warehouse = await newWarehouse();
    await grantStoreWarehouse(actor, store.id, warehouse.id, { isDefault: true });

    const archived = await updateWarehouse(actor, warehouse.id, { status: "ARCHIVED" });
    expect(archived.archivedAt).not.toBeNull();
    await expect(
      assertStoreWarehouseAccess(getDb(), store.id, warehouse.id),
    ).rejects.toMatchObject({ code: "WAREHOUSE_ACCESS_DENIED" });
    await expect(
      updateWarehouse(actor, warehouse.id, { name: "Renamed" }),
    ).rejects.toMatchObject({ code: "WAREHOUSE_ARCHIVED" });

    const stocked = await newWarehouse();
    const unit = await createUnit({
      code: `U_${suffix()}`.toUpperCase(),
      name: "Piece",
      dimension: "COUNT",
    });
    const product = await createProduct({
      name: "Stocked",
      slug: `stocked-${suffix()}`,
      measurementDimension: "COUNT",
    });
    const variant = await createVariant(product.id, {
      sku: `sku-${suffix()}`,
      baseUnitCode: unit.code,
    });
    await sql`
      insert into warehouse_stock (warehouse_id, variant_id, on_hand_quantity)
      values (${stocked.id}, ${variant.id}, 5)
    `;
    await expect(
      updateWarehouse(actor, stocked.id, { status: "ARCHIVED" }),
    ).rejects.toMatchObject({ code: "WAREHOUSE_IN_USE" });
  });
});

describe("store members and scoped authorization", () => {
  it("grants, changes and removes store roles with audit", async () => {
    const { listStoreMembers, removeStoreMember, upsertStoreMember } = await import(
      "@/modules/stores/members"
    );
    const { authorizeStore } = await import("@/server/authz");
    const actor = await adminActor();
    const store = await newStore();
    const member = await createUser("VIEWER");

    await upsertStoreMember(actor, store.id, member.id, "VIEWER");
    await expect(
      authorizeStore(member, store.id, { write: true }),
    ).rejects.toMatchObject({ status: 403 });

    await upsertStoreMember(actor, store.id, member.id, "STORE_MANAGER");
    await expect(
      authorizeStore(member, store.id, { write: true }),
    ).resolves.toMatchObject({ role: "STORE_MANAGER" });

    const members = await listStoreMembers(store.id);
    expect(members.data).toEqual([
      expect.objectContaining({ userId: member.id, role: "STORE_MANAGER" }),
    ]);

    await removeStoreMember(actor, store.id, member.id);
    await expect(authorizeStore(member, store.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      removeStoreMember(actor, store.id, member.id),
    ).rejects.toMatchObject({ status: 404 });

    expect(await auditActions(`${store.id}:${member.id}`)).toEqual([
      "store_member.added",
      "store_member.role_changed",
      "store_member.removed",
    ]);
  });

  it("rejects scoped roles for global admins and unknown users", async () => {
    const { upsertStoreMember } = await import("@/modules/stores/members");
    const actor = await adminActor();
    const store = await newStore();
    const owner = await createUser("OWNER");

    await expect(
      upsertStoreMember(actor, store.id, owner.id, "VIEWER"),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(
      upsertStoreMember(actor, store.id, `missing-${suffix()}`, "VIEWER"),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("requireGlobalAdmin rejects unauthenticated requests", async () => {
    const { requireGlobalAdmin } = await import("@/server/authz");
    await expect(
      requireGlobalAdmin(new Request("http://localhost/api/v1/stores")),
    ).rejects.toMatchObject({ status: 401 });
  });
});
