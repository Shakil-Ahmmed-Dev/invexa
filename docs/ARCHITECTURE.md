# Invexa Architecture (Phase 10)

## Runtime / Deployment
- **App**: Next.js 16.5.1 (App Router) on Vercel Hobby. Node 22 LTS in CI; local dev on Node 20+.
- **DB**: PostgreSQL 18 (Neon default; vanilla Postgres/Docker also supported). Single database.
- **Background**: no dedicated worker. Vercel Cron (`vercel.json`) hits `GET /api/internal/tick` daily (`0 3 * * *` UTC, secret-protected), and `POST /api/internal/tick` supports targeted category runs. Tick drains bounded batches (<=50 jobs, ~20s budget) using Postgres claims/leases. Daily Vercel cron is backstop only; correctness never depends on cron cadence.
- **Correctness rule**: lazy reservation expiry on relevant reads/writes; sweeper is best-effort.

## Module Layout
```
src/
  app/
    api/v1/...            # thin route handlers (validation, auth, call service, map errors)
    api/internal/tick/    # internal dispatcher
    (dashboard)/...       # admin UI (placeholder/layout only as needed)
  modules/
    catalog/
      schemas.ts          # Zod contracts (single source of truth, also rendered to OpenAPI)
      categories.ts       # category CRUD + cycle detection
      brands.ts           # brand CRUD
      units.ts            # measurement units
      products.ts         # products + variants, canonical-unit validation
      conversions.ts      # per-variant unit conversions
      store-products.ts   # store overrides + getEffectiveProduct
    stores/
      schemas.ts          # Zod contracts for stores/settings/warehouses/access
      stores.ts           # store lifecycle + settings (currency-change guard)
      warehouses.ts       # warehouses + store_warehouse_access + access check
      members.ts          # user_store_access management
    inventory/
      schemas.ts          # Zod contracts for stock, movements, transfers, reconciliation
      stock.ts            # pool/warehouse locking, operator movements, tracking-mode switch
      transfers.ts        # warehouse-to-warehouse transfers (paired movements)
      reconciliation.ts   # read-only ledger vs projection drift report
    reservations/
      schemas.ts          # Zod contracts for availability, reservations, fulfillment, cancel
      expiry.ts           # shared lazy-expiry and tick-sweeper transition logic
      availability.ts     # store availability batch snapshot (with lazy expiry)
      reservations.ts     # reservation create, list/get, fulfill, cancel services
    integrations/
      schemas.ts          # Zod contracts for integration clients, credentials, scopes
      keys.ts             # API key generation, prefix parsing, SHA-256 constant-time verify
      clients.ts          # 1:1 store integration client lifecycle & audit
      credentials.ts      # credential issue, rotation with grace window, revoke, auth
    erp/
      schemas.ts          # Zod contracts for ERP adapters, normalization preview, product mappings
      mappings.ts         # erp_product_mappings CRUD, bulk upsert, external-ID resolution & audit
      adapters/
        types.ts          # ErpAdapter contract interface
        mongo-erp.ts      # Shared Mongoose ERP adapter (Grahok/Pushtidhara schemas & normalizers)
        grahok.ts         # Grahok adapter registration
        pustidhara.ts     # Pushtidhara adapter registration (with pushtidhara alias)
        registry.ts       # Adapter registry & payload normalization preview
    imports/
      schemas.ts          # Zod contracts for migration/import batches, execution, and reconciliation
      imports.ts          # Dry-run/live import batches, mapping upsert, opening stock, reconciliation report
    returns/
      schemas.ts          # Zod contracts for stock returns (RESTOCK / WRITE_OFF)
      returns.ts          # return recording, restock movements, list/get
    outbox/
      cursor.ts           # opaque publication_seq cursor helpers
      schemas.ts          # Zod contracts for webhooks, outbox events, deliveries, replay
      webhooks.ts         # webhook endpoint CRUD & secret rotation
      events.ts           # transactional outbox emission & commit-safe pull feed
      delivery.ts         # best-effort delivery, tick worker, backoff, dead-letter, replay
    ops/
      schemas.ts          # Zod contracts for operational metrics, alerts, and audit log queries
      metrics.ts          # read-only Postgres operational metrics & alert threshold evaluation
      audit.ts            # cursor-paginated audit_log reader
  server/
    db.ts                 # postgres.js + drizzle
    db-errors.ts          # SQLSTATE mapping -> stable API errors
    auth.ts               # Better Auth config
    authz.ts              # session user, global role, store access + dashboard rate limit
    integration-auth.ts   # API key extraction, scope checks, store derivation, rate limit
    idempotency.ts        # (credentialId, Idempotency-Key) replay/conflict middleware
    rate-limit.ts         # fixed 1-min UTC window counters in Postgres (env-tunable)
    audit.ts              # transactional audit_log writer (USER/INTEGRATION/SYSTEM)
    alerts.ts             # structured alert logger + best-effort ALERT_WEBHOOK_URL dispatcher
    pagination.ts         # opaque keyset cursor helpers
    http.ts               # route handler wrapper, request telemetry, body/query parsing
    env.ts                # env parsing/validation
    logger.ts             # structured JSON logger with automatic secret redaction
    errors.ts             # problem+json helpers + stable codes
  lib/
    money.ts              # bigint minor units, currency precision
    quantity.ts           # decimal.js NUMERIC(18,3) + conversion helpers
    ulid.ts
    signature.ts          # webhook HMAC
```
Dependency direction: `app -> modules -> server/lib`. Domain services do not import Next request/response objects.

## Data Flow
- Route handler: authenticate -> authorize -> validate (Zod) -> service -> response.
- Stock-changing services: open transaction -> lock `stock_pools` row (`FOR UPDATE`) in ascending variant order -> validate invariants -> write movement/event/balance/outbox/idempotency/audit -> commit.
- Outbox/webhooks: insert outbox row in same transaction; after commit attempt best-effort delivery (never blocks response correctness); tick retries durably.

## Inventory Model
- **Authoritative physical stock**: global per variant (`stock_pools`). Central mode stores `on_hand_quantity` in pool; warehouse mode stores on-hand in `warehouse_stock` and keeps pool as reserved/lock anchor.
- **Reserved**: global per variant in `stock_pools.reserved_quantity`; never per-warehouse.
- **Available**: `on_hand - reserved` (central) or `sum(warehouse_stock.on_hand) - reserved` (warehouse mode), computed under lock for mutations.
- **Ledgers**: `stock_movements` append-only for physical changes; `reservation_events` append-only for reserve/fulfill/release/expire.
- **No negative stock**: DB CHECKs + locked transactional updates.
- **Ledger addressing**: a movement with `warehouse_id` NULL changed the CENTRAL pool on-hand; a movement with `warehouse_id` set changed that `warehouse_stock` row. Projections are therefore recomputable from `stock_movements` alone.
- **Lock order**: `stock_pools` row `FOR UPDATE` (created lazily at zero), then warehouse rows `FOR SHARE` and `warehouse_stock` rows `FOR UPDATE` in ascending warehouse id. Holding the warehouse `FOR SHARE` blocks a concurrent archive, which takes `FOR UPDATE`.
- **Reservation lock order**: existing-reservation mutations (`fulfill`, `cancel`, `expire`) lock `reservations` `FOR UPDATE` first, then `stock_pools` `FOR UPDATE` in ascending variant id, then `warehouses` `FOR SHARE` and `warehouse_stock` `FOR UPDATE`. Reservation creation runs lazy expiry in separate transactions before locking `stores` (`FOR SHARE`), `store_settings` (`FOR SHARE`), and `stock_pools` (`FOR UPDATE` in ascending variant id).

## Idempotency / Concurrency
- Idempotency table keyed by `(integration_credential_id, idempotency_key)` stores request hash, status, response snapshot, timestamps (24h retention).
- Same key + same hash + completed => replay response. In-progress => 409 `IDEMPOTENCY_IN_PROGRESS`. Different hash => 422 `IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY`.
- Domain uniqueness guards supplement idempotency (e.g. store+external order reference).

## AuthN/AuthZ
- Humans: Better Auth (email/password), DB sessions, admin-created users, owner seeded.
- Machines: integration credential per store (`erp_clients` 1:1 store), API key hashed at rest, shown once, scoped.
- Authorization: server-side policies; store access via `user_store_access`; warehouse fulfillment gated by `store_warehouse_access` in both modes.
- Role matrix: OWNER/ADMIN administer the platform and see every store; STORE_MANAGER reads and writes assigned stores (store products, member list); VIEWER reads assigned stores. Scoped roles are never granted to OWNER/ADMIN users.
- Administrative mutations lock the store (or warehouse) row `FOR UPDATE` and write `audit_log` in the same transaction.
- Internal: `tick` uses `Authorization: Bearer $CRON_SECRET` constant-time compare.

## Error Handling
- RFC 9457 Problem Details (`application/problem+json`) with stable `code`, `type`, `title`, `status`, `detail`, optional `errors`/`instance`.
- No secrets/PII leakage in logs or problem details.

## Observability / Ops
- Structured JSON logs with `X-Request-Id` correlation, HTTP request telemetry (`http.request`), tick summaries (`tick.completed`), and defence-in-depth secret redaction (`redactContext`, `redactString`).
- Audit log append-only for critical mutations, queryable by `OWNER`/`ADMIN` via `GET /api/v1/ops/audit-logs`.
- Operational metrics & threshold alerting (`GET /api/v1/ops/metrics`, `emitAlert` -> structured log + optional `ALERT_WEBHOOK_URL`).
- Security headers and `Cache-Control: no-store` on `/api/*` configured in `next.config.ts`; Vercel Cron configured in `vercel.json`.
- Backup, restore, secret rotation, and incident runbooks documented in `docs/OPERATIONS.md`.

## Vercel Constraints (Hobby)
- Cron daily; function duration limited; private repo cannot enforce required GH checks. Mitigations documented; architecture remains portable to Vercel Pro + dedicated worker.
