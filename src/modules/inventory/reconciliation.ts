import type { Sql, TransactionSql } from "postgres";

export type ReconciliationSql = Sql | TransactionSql;
import { z } from "zod";
import { getSql } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { formatQuantity } from "@/lib/quantity";
import { InventoryDriftDto, ReconciliationQuery, ReconciliationReport } from "./schemas";
import { q } from "./stock";

type Drift = z.infer<typeof InventoryDriftDto>;
type Report = z.infer<typeof ReconciliationReport>;

const CursorPayload = z.object({ v: z.literal(1), variantId: z.uuid() });

function encodeCursor(variantId: string): string {
  return Buffer.from(JSON.stringify({ v: 1, variantId }), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): string {
  try {
    return CursorPayload.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    ).variantId;
  } catch {
    throw new AppError(
      400,
      ProblemCode.INVALID_CURSOR,
      "Invalid cursor",
      "The reconciliation cursor is malformed. Omit it to start from the beginning.",
    );
  }
}

interface PoolCheckRow {
  variant_id: string;
  tracking_mode: "CENTRAL" | "WAREHOUSE";
  on_hand: string | null;
  reserved: string;
  ledger_central: string;
  ledger_reserved: string;
  warehouse_total: string;
}

interface WarehouseCheckRow {
  variant_id: string;
  warehouse_id: string;
  expected: string;
  actual: string;
}

async function evaluatePoolsAndWarehouses(
  sql: ReconciliationSql,
  pools: PoolCheckRow[],
): Promise<Drift[]> {
  const drift: Drift[] = [];
  const variantIds = pools.map((row) => row.variant_id);

  for (const pool of pools) {
    const onHand = q(pool.on_hand);
    const ledgerCentral = q(pool.ledger_central);
    if (!ledgerCentral.equals(onHand)) {
      drift.push({
        kind: "POOL_ON_HAND",
        variantId: pool.variant_id,
        warehouseId: null,
        expected: formatQuantity(ledgerCentral),
        actual: formatQuantity(onHand),
      });
    }

    const reserved = q(pool.reserved);
    const ledgerReserved = q(pool.ledger_reserved);
    if (!ledgerReserved.equals(reserved)) {
      drift.push({
        kind: "RESERVED",
        variantId: pool.variant_id,
        warehouseId: null,
        expected: formatQuantity(ledgerReserved),
        actual: formatQuantity(reserved),
      });
    }

    // CENTRAL is covered by a CHECK constraint; WAREHOUSE needs this check.
    const total = q(pool.warehouse_total);
    if (pool.tracking_mode === "WAREHOUSE" && reserved.gt(total)) {
      drift.push({
        kind: "RESERVED_EXCEEDS_ON_HAND",
        variantId: pool.variant_id,
        warehouseId: null,
        expected: formatQuantity(total),
        actual: formatQuantity(reserved),
      });
    }
  }

  if (variantIds.length > 0) {
    const warehouseRows = await sql<WarehouseCheckRow[]>`
      with ledger as (
        select variant_id, warehouse_id, sum(quantity_delta) as total
          from stock_movements
         where warehouse_id is not null and variant_id = any(${variantIds}::uuid[])
         group by variant_id, warehouse_id
      ), projection as (
        select variant_id, warehouse_id, on_hand_quantity as total
          from warehouse_stock
         where variant_id = any(${variantIds}::uuid[])
      )
      select
        coalesce(l.variant_id, p.variant_id) as variant_id,
        coalesce(l.warehouse_id, p.warehouse_id) as warehouse_id,
        coalesce(l.total, 0)::text as expected,
        coalesce(p.total, 0)::text as actual
      from ledger l
      full outer join projection p
        on p.variant_id = l.variant_id and p.warehouse_id = l.warehouse_id
      where coalesce(l.total, 0) <> coalesce(p.total, 0)
      order by 1, 2
    `;
    for (const row of warehouseRows) {
      drift.push({
        kind: "WAREHOUSE_ON_HAND",
        variantId: row.variant_id,
        warehouseId: row.warehouse_id,
        expected: formatQuantity(q(row.expected)),
        actual: formatQuantity(q(row.actual)),
      });
    }
  }

  return drift;
}

/**
 * Recompute projections from the append-only ledgers for a fixed set of
 * variant IDs inside an active read-only snapshot.
 */
export async function checkVariantLedgerDrift(
  sql: ReconciliationSql,
  variantIds: string[],
): Promise<Drift[]> {
  const uniqueIds = [...new Set(variantIds)];
  if (uniqueIds.length === 0) return [];

  const pools = await sql<PoolCheckRow[]>`
    select
      p.variant_id,
      p.tracking_mode,
      p.on_hand_quantity::text as on_hand,
      p.reserved_quantity::text as reserved,
      (select coalesce(sum(m.quantity_delta), 0)::text
         from stock_movements m
        where m.variant_id = p.variant_id and m.warehouse_id is null) as ledger_central,
      (select coalesce(sum(case when e.event_type = 'RESERVED'
                                 then e.quantity else -e.quantity end), 0)::text
         from reservation_events e
         join reservation_items i on i.id = e.reservation_item_id
        where i.variant_id = p.variant_id) as ledger_reserved,
      (select coalesce(sum(w.on_hand_quantity), 0)::text
         from warehouse_stock w
        where w.variant_id = p.variant_id) as warehouse_total
    from stock_pools p
    where p.variant_id = any(${uniqueIds}::uuid[])
    order by p.variant_id
  `;

  return evaluatePoolsAndWarehouses(sql, pools);
}

/**
 * Recompute projections from the append-only ledgers for one page of pools
 * (ordered by variant id) and report every mismatch. Read-only: drift is
 * reported, never corrected (D-007). Runs in a REPEATABLE READ snapshot so the
 * ledger and projections are compared at the same point in time.
 */
export async function reconcileInventory(
  query: z.infer<typeof ReconciliationQuery>,
): Promise<Report> {
  const after = query.cursor ? decodeCursor(query.cursor) : null;

  return getSql().begin("isolation level repeatable read read only", async (sql) => {
    const pools = await sql<PoolCheckRow[]>`
      select
        p.variant_id,
        p.tracking_mode,
        p.on_hand_quantity::text as on_hand,
        p.reserved_quantity::text as reserved,
        (select coalesce(sum(m.quantity_delta), 0)::text
           from stock_movements m
          where m.variant_id = p.variant_id and m.warehouse_id is null) as ledger_central,
        (select coalesce(sum(case when e.event_type = 'RESERVED'
                                   then e.quantity else -e.quantity end), 0)::text
           from reservation_events e
           join reservation_items i on i.id = e.reservation_item_id
          where i.variant_id = p.variant_id) as ledger_reserved,
        (select coalesce(sum(w.on_hand_quantity), 0)::text
           from warehouse_stock w
          where w.variant_id = p.variant_id) as warehouse_total
      from stock_pools p
      where ${after}::uuid is null or p.variant_id > ${after}::uuid
      order by p.variant_id
      limit ${query.limit + 1}
    `;

    const page = pools.slice(0, query.limit);
    const drift = await evaluatePoolsAndWarehouses(sql, page);

    const last = page.at(-1);
    return {
      checkedPools: page.length,
      drift,
      nextCursor: pools.length > query.limit && last ? encodeCursor(last.variant_id) : null,
      asOf: new Date().toISOString(),
    };
  });
}
