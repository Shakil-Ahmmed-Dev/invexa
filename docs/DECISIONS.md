# Invexa Decisions Log

This file records binding decisions of record. Superseded ideas are noted explicitly.

## D-001: Single Next.js App (2026-12-09)
One Next.js 16.5.1 app hosts dashboard, `/api/v1`, internal tick, and Better Auth routes. Modular domain layer avoids coupling to HTTP/UI. **Supersedes:** earlier notion of a dedicated Node worker for MVP.

## D-002: Vercel Hobby MVP (2026-12-09)
Deploy on Vercel Hobby; no VPS/PaaS/Redis/queue. Postgres outbox + tick endpoint for background work; lazy expiry for correctness; daily cron as backstop. Verify plan limits before deployment. Private repo accepted with manual PR review limitation.

## D-003: PostgreSQL + Drizzle (2026-12-09)
PostgreSQL 18 (Neon default, vanilla compatible). Drizzle ORM + drizzle-kit generating plain SQL, manually reviewed. `postgres.js` with `prepare: false`. No Prisma.

## D-004: Single Organization, 1:1 Store-ERP (2026-12-09)
No org/billing layer. One store = one ERP integration always. Per-store integration credentials and access scopes.

## D-005: Catalog + Variants (2026-12-09)
Products (descriptive) + variants (SKU/base unit, stock/reservation level). Hierarchical categories, brands, units/conversions. No global/variant price fields.

## D-006: Central Inventory Default (2026-12-09)
`CENTRAL` is platform default: global per-variant pool, warehouse-independent reservations, optional warehouse traceability on fulfillment. `WAREHOUSE` mode additive with explicit audited backfill; no mixed modes per variant.

## D-007: Ledgers + Projections (2026-12-09)
Immutable `stock_movements` and `reservation_events` are authoritative sources. `stock_pools`/`warehouse_stock` are maintained projections/caches. Reconciliation reports drift; never silently corrects.

## D-008: Reservations (2026-12-09)
Order-bound, idempotent, all-or-nothing multi-item create. Partial fulfillment allowed; physical stock deducted only on fulfillment. Default `MANUAL` (no auto expiry). `AUTOMATIC`: 60-minute TTL snapshot when enabled; `HYBRID`: schema-ready but rejected until lifecycle conditions are specified from real ERP data. Lazy expiry + sweeper use same transition logic.

## D-009: Store-Only Pricing (2026-12-09)
`store_products.price_minor_units` BIGINT; currency/tz from `store_settings`; enable requires valid price; no global price fallback; currency change requires explicit audited repricing; historical ERP order snapshots never rewritten.

## D-010: API Conventions (2026-12-09)
`/api/v1`, Zod-generated+committed OpenAPI, RFC 9457 problem+json with stable `code`, cursor pagination, request IDs, DB rate limits.

## D-011: AuthN/AuthZ (2026-12-09)
Better Auth DB sessions for humans; hashed per-store API keys for integration clients; global OWNER/ADMIN, store-scoped STORE_MANAGER/VIEWER via `user_store_access`; warehouse-level user RBAC deferred.

## D-012: Idempotency (2026-12-09)
`(credential, key)` scope, request body hash, response snapshot, 24h retention, replay/409/422 semantics plus domain-level uniqueness.

## D-013: Outbox / Webhooks (2026-12-09)
Transactional outbox in same DB transaction; no HTTP inside inventory transactions; post-commit best-effort attempt; durable retries via tick. HMAC-SHA256 over `timestamp.rawBody`, 5-min tolerance, ULIDs, commit-safe publication sequence cursor, pull feed + admin replay.

## D-014: Numeric Integrity (2026-12-09)
Quantities `NUMERIC(18,3)` canonical base units, decimal.js; money `BIGINT` minor units + ISO precision; no floats; quantities in ERP APIs are base units only; reject unsupported precision.

## D-015: Documentation-First / Phases (2026-12-09)
Phase 1 docs before migration; additive migrations; phase PRs; checklist tracking; no non-local migration without human approval.

## D-016: ERP Artifacts Blocker (2026-12-09)
Generic adapters and mapping tables only until real Grahok/Pushtidhara schema dumps are supplied; those dumps are hard prerequisites for Phases 9/10.

## D-017: Return Scope (2026-12-09)
Single `POST /api/v1/returns` with RESTOCK/WRITE_OFF disposition; immutable records; no multi-stage/quarantine state machine in MVP.

## D-018: Catalog API, Effective Product and Pricing (2026-12-09)
Global catalog reads require a session; global writes require global OWNER/ADMIN. Store product reads require store access; writes require STORE_MANAGER or global admin; invisible stores return 404 and archived stores reject writes. Store product list/detail return the effective product (`getEffectiveProduct`) merging store overrides over catalog; `NULL` descriptive overrides inherit. Price exists only on `store_products`, is parsed with the store currency exponent from `store_settings.currency_code`, and is exposed as a decimal string; enabling requires a non-null price. Catalog lists use an opaque `(created_at, id)` keyset cursor (default 25, max 100). Units are dimension-tagged only; conversions live per variant with the base conversion implicit.

## D-019: Stores, Warehouses and Access Administration (2026-12-09)
Creating or changing stores, store settings, warehouses, store-warehouse grants and store membership requires global OWNER/ADMIN; STORE_MANAGER cannot widen its own access. Stores are created with their settings row in one transaction. Archived stores reject changes except unarchive and access removal (narrowing). Store currency cannot change while any store product carries a price (`STORE_REPRICING_REQUIRED`); price writes hold the settings row `FOR SHARE` so the check cannot race. `HYBRID` is rejected at the settings API (`RESERVATION_POLICY_UNSUPPORTED`). Store-warehouse grants are soft-revoked to keep fulfillment history explainable; at most one active default per store. Archiving a warehouse requires zero on-hand stock and revokes its grants. Every administrative mutation appends an `audit_log` row in the same transaction.

## D-020: Inventory Ledger, Tracking Mode and Reconciliation (2026-12-09)
Operator stock movements and transfers require global OWNER/ADMIN until integration credentials land (Phase 6). `stock_movements.warehouse_id` NULL means the movement changed the CENTRAL pool on-hand; non-NULL means it changed that warehouse's `warehouse_stock` row, so every projection is recomputable from the ledger. Pools are created lazily in CENTRAL mode at zero. CENTRAL -> WAREHOUSE is a one-way, audited switch that moves central on-hand into a chosen warehouse through paired `CORRECTION` movements and sets `stock_pools.on_hand_quantity` to NULL; WAREHOUSE -> CENTRAL is rejected (`TRACKING_MODE_LOCKED`). Transfers are WAREHOUSE-only and complete immediately (no in-transit state in MVP). Outflows never take on-hand below the global reserved quantity. Reconciliation runs in a read-only REPEATABLE READ snapshot and reports drift without correcting it.

## D-021: Availability, Order-Bound Reservations and Lazy Expiry (2026-12-10)
Store availability is queried per store for up to 100 variants after lazily expiring any due reservations touching those variants. Reservations are order-bound, atomic across all items, require active/enabled `store_products`, and replay idempotently by `(store_id, external_order_id)` (`CONFLICT` if items differ). Fulfillment is idempotent per `(store_id, external_reference)`, supports partial fulfillment, checks `assertStoreWarehouseAccess` whenever `warehouseId` is given, and writes `FULFILLMENT` `stock_movements` with `warehouse_id = NULL` in `CENTRAL` mode (keeping optional `warehouse_id` on `reservation_fulfillments` for traceability) or `warehouse_id` set in `WAREHOUSE` mode. Lazy expiry and the `expiries` tick sweeper share `expireLockedReservation`; when `fulfill` or `cancel` encounters a due reservation, the transaction commits the `EXPIRED` transition before throwing `409 RESERVATION_EXPIRED` so the release of reserved stock is never rolled back.

## D-022: Integration Credentials, Rate Limits & Idempotency Middleware (2026-12-10)
Integration clients are strictly 1:1 with stores (`integration_clients.store_id` unique) and administered by global `OWNER`/`ADMIN`. API keys use `invx_<12-hex>.<secret>`, are SHA-256 hashed at rest, and are returned once on creation or rotation (`gracePeriodSeconds` defaults to 0 for immediate revocation, or caps the old credential's `expires_at` for zero-downtime rotation). Integration runtime routes (`/api/v1/integration/*`) accept `X-Api-Key` or `Authorization: Bearer`, derive the store strictly from the authenticated credential, enforce least-privilege scopes (`catalog:read`, `inventory:read`, `reservations:read`, `reservations:write`, `returns:write`, `events:read`), and record `INTEGRATION` audit actors. Fixed 1-minute UTC window counters in `rate_limit_counters` enforce `300/min` (`integration_general`), `60/min` (`integration_stock`), and `600/min` (`dashboard`) with `429 RATE_LIMIT_EXCEEDED` and `Retry-After`. Mutating integration endpoints require `Idempotency-Key`, hashing `METHOD + pathname + rawBody` per `(credential_id, idempotency_key)` with 24h TTL (`400`/`409`/`422`/replay semantics and `IN_PROGRESS` cleanup on error).

## D-023: Returns, Transactional Outbox, Webhooks, Pull Feed & Replay (2026-12-10)
Stock returns follow D-017: a single append-only `stock_returns` record with `RESTOCK` (increments central pool or granted `WAREHOUSE` stock via `RETURN_RESTOCK` `stock_movements`) or `WRITE_OFF` (no stock change), optionally validated against a store `fulfillmentId` containing that variant. Domain mutations insert immutable `outbox_events` rows (ULID id, monotonic `publication_seq`) and `PENDING` `outbox_deliveries` rows inside the domain transaction, then attempt best-effort HTTP delivery post-commit with HMAC-SHA256 (`v1=<hex>` over `${timestamp}.${rawBody}`, 5-minute replay tolerance, 24h dual-secret grace on rotation). `POST /api/internal/tick` (`outbox`) claims due deliveries via `FOR UPDATE SKIP LOCKED` with a 30s lease, exponential backoff, and dead-lettering after `maxAttempts`. The pull feed (`GET /api/v1/integration/events`, `GET /api/v1/outbox/events`) uses `xmin < pg_snapshot_xmin(pg_current_snapshot())` so concurrent uncommitted sequences are never silently skipped, and admins can replay any event or delivery without mutating `outbox_events`.

## D-024: Operations Hardening, Observability, Alerting & Cron (2026-12-10)
Structured logs enforce automatic secret redaction (`invx_` keys, `Bearer` tokens, sensitive field names, sanitized `Error` objects) and record `http.request` and `tick.completed` telemetry with `X-Request-Id`. Rate-limit buckets read `RATE_LIMIT_*_PER_MIN` overrides at runtime. Operational visibility is exposed to `OWNER`/`ADMIN` via read-only `GET /api/v1/ops/metrics` (queue depth, lag, overdue reservations, expiring credentials, threshold alerts) and `GET /api/v1/ops/audit-logs`. Critical anomalies (reconciliation drift, outbox dead-letters, tick category failures) trigger `emitAlert` (structured log + best-effort `ALERT_WEBHOOK_URL`). `vercel.json` schedules daily `GET /api/internal/tick` cron execution, `next.config.ts` enforces baseline security headers and `no-store` API caching, and `docs/OPERATIONS.md` defines backup/restore, rotation, and incident runbooks.

## D-025: ERP Adapters & Product Mappings (Grahok / Pushtidhara) (2026-12-10)
Inspected the real Grahok (`grahok-database-next/models`) and Pushtidhara (`pustidhara/models`) Mongoose codebases: both share identical `Product`, `CustomerEntry`, and `VendorEntry` schemas with `BDT` currency, no SKU/barcode fields on `Product`, and MongoDB ObjectId (`_id`) as the stable external product identifier. Registered concrete `grahok` and `pustidhara` (alias `pushtidhara`) adapters implementing `ErpAdapter` with Decimal/minor-unit payload normalization, Extended JSON (`{ $oid }`, `{ $date }`) and populated ref support, and order status mapping (`Pending`/`On Hold`/`Confirmed` -> `RESERVE`, `Shipped`/`Delivered` -> `FULFILL`, `Cancelled` -> `CANCEL`). Because legacy ERPs decremented `Product.inStock` without a zero floor, negative `inStock` values emit a `NEGATIVE_OPENING_STOCK` warning with `openingStockQuantity: null`. `erp_product_mappings` supports admin CRUD, atomic bulk upsert (up to 100 items), soft-archival (`ARCHIVED`), and `catalog:read` runtime batch resolution (`POST /api/v1/integration/mappings/resolve`), all audited in `audit_log`.

## D-026: Migration/Import Batches, Opening Stock & Reconciliation (2026-12-10)
Phase 10 implements audited migration/import batches (`import_batches`, `import_batch_items`, `import_validation_results`) per integration client (`OWNER`/`ADMIN` only). Batches default to `dryRun: true`, validating every item via the client's `ErpAdapter`, checking duplicate external IDs and duplicate mapped variants, verifying warehouse tracking mode and `store_warehouse_access` grants, and guarding against duplicate `OPENING` stock movements (`skipExistingOpeningStock: true`). Live batches (`dryRun: false` or `POST .../execute` from a `COMPLETED` dry-run batch) run atomically: any item failure marks the batch `FAILED` with zero catalog/mapping/stock side effects, while passing batches upsert `erp_product_mappings`, sync `store_products` (holding `store_settings` `FOR SHARE`), post `OPENING` `stock_movements` in ascending `variantId` lock order (`sourceType: "import_batch"`), emit `inventory.stock_adjusted` and `import.batch_completed` outbox events, and record `audit_log`. Legacy negative `inStock` values never post negative opening stock unless an explicit non-negative `openingStockOverride` is supplied. `GET .../reconciliation` evaluates a read-only `REPEATABLE READ` snapshot comparing legacy ERP prices and expected opening stock against `erp_product_mappings`, `store_products`, `stock_pools`/`warehouse_stock`, `stock_movements`, and `checkVariantLedgerDrift`.
