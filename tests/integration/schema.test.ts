import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
}, 180_000);

afterAll(async () => {
  await sql?.end({ timeout: 5 });
  await database?.stop();
});

describe("schema migration", () => {
  it("creates all 38 foundational tables", async () => {
    const rows = await sql<{ count: number }[]>`
      select count(*)::int as count
      from information_schema.tables
      where table_schema = 'public'
    `;
    expect(rows[0]?.count).toBe(38);
  });

  it("protects append-only ledgers from update and delete", async () => {
    const id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    await sql`
      insert into outbox_events (id, event_type, occurred_at, payload)
      values (${id}, 'test.event', now(), '{}'::jsonb)
    `;

    await expect(
      sql`update outbox_events set event_type = 'tampered' where id = ${id}`,
    ).rejects.toThrow(/append-only/);

    await expect(
      sql`delete from outbox_events where id = ${id}`,
    ).rejects.toThrow(/append-only/);
  });

  it("enforces reserved_quantity <= on_hand_quantity", async () => {
    const unit = randomUUID();
    const product = randomUUID();
    const variant = randomUUID();

    await sql`
      insert into units (code, name, dimension)
      values (${`u${unit.slice(0, 8)}`}, 'Pieces', 'COUNT')
    `;
    await sql`
      insert into products (id, name, slug, measurement_dimension)
      values (${product}, 'Test product', ${`p-${product}`}, 'COUNT')
    `;
    await sql`
      insert into product_variants (id, product_id, sku, base_unit_code, measurement_dimension)
      values (
        ${variant},
        ${product},
        ${`sku-${variant}`},
        ${`u${unit.slice(0, 8)}`},
        'COUNT'
      )
    `;

    await expect(sql`
      insert into stock_pools (variant_id, on_hand_quantity, reserved_quantity)
      values (${variant}, 1.000, 2.000)
    `).rejects.toThrow(/stock_pools_reserved_lte_on_hand/);
  });
});
