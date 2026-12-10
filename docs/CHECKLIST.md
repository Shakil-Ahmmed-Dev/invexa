# Invexa Implementation Checklist

Status: `[ ]` pending, `[~]` in progress, `[x]` done, `[!]` blocked.

## Phase 0 - Discovery & Architecture Validation
- [x] Inspect repository, package manager, Next/TS/Tailwind config.
- [x] Confirm baseline: Next 16.5.1 scaffold, no DB/auth/API/domain/tests/docs.
- [x] Confirm constraints: Vercel Hobby, no Redis/worker, Postgres 18, Drizzle.
- [x] Resolve architecture contradictions (inventory mode, currency placement, HYBRID scope).

## Phase 1 - Foundation
- [x] Create `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DATABASE.md`, `docs/API.md`, `docs/DECISIONS.md`, `docs/CHECKLIST.md`.
- [x] Add dependencies (drizzle-orm, drizzle-kit, postgres, better-auth, zod, decimal.js, ulid, vitest, testcontainers, tsx).
- [x] Add env/config validation and `.env.example`.
- [x] Implement DB client (`postgres.js`, `prepare:false`) and Drizzle config.
- [x] Define full foundational schema in Drizzle modules (38 tables).
- [x] Generate and manually review initial SQL migration (constraints, indexes, append-only triggers).
- [x] Apply migration to fresh local Postgres 18 and verify one-to-one with `docs/DATABASE.md`.
- [x] Implement Better Auth (Drizzle adapter, DB sessions) + route handler.
- [x] Implement `db:seed-owner` (idempotent, no password overwrite, prod guard).
- [x] Implement `GET /api/v1/health` and `GET /api/v1/me` (problem+json errors).
- [x] Implement `POST /api/internal/tick` auth/contract (401/400/200 verified).
- [x] Add Vitest unit/integration setup (Testcontainers + CI service Postgres).
- [x] Add GitHub Actions CI (typecheck, lint, unit, integration).
- [x] Run all checks and record results (typecheck, lint, unit 14, integration 3, build, auth smoke).
- [x] Commit on `phase/1-foundation`.
- [ ] Open PR to `main` (blocked: no git remote configured).

## Phase 2 - Catalog (products/variants/units/categories/brands)
- [x] Product/variant/category/brand CRUD services + APIs.
- [x] Unit conversions and canonical-unit validation.
- [x] Store product override model (no global price).
- [x] AuthZ: global catalog writes require OWNER/ADMIN; catalog reads require a session; store products require store access.
- [x] Opaque keyset pagination (default 25, hard max 100) across catalog lists.
- [x] Domain error codes: CONFLICT, INVALID_CURSOR, CATEGORY_CYCLE_DETECTED, UNIT_DIMENSION_MISMATCH, CONVERSION_FACTOR_INVALID, INVALID_PRICE, STORE_PRODUCT_PRICE_REQUIRED, STORE_SETTINGS_MISSING, STORE_ARCHIVED.
- [x] Extend OpenAPI generation and regenerate `openapi.json`.
- [x] Integration tests for catalog services, store overrides, pricing precision, pagination, and store authorization.
- [x] Run typecheck, lint, unit, integration, build; commit Phase 2.

## Phase 3 - Stores/Warehouses/Access
- [x] Store lifecycle (create with settings, update, archive/unarchive) services + APIs.
- [x] Store settings management (HYBRID rejected, currency change blocked while priced, IANA tz, ISO 4217).
- [x] Warehouse lifecycle (create, update, archive guarded by on-hand stock, revokes grants).
- [x] store_warehouse_access grant/update/soft-revoke, single default, priority ordering, `assertStoreWarehouseAccess`.
- [x] Store membership (`user_store_access`) management.
- [x] RBAC: OWNER/ADMIN platform administration; scoped store reads; members list for STORE_MANAGER+.
- [x] Transactional audit log for all administrative mutations.
- [x] Domain error codes: STORE_REPRICING_REQUIRED, RESERVATION_POLICY_UNSUPPORTED, WAREHOUSE_ARCHIVED, WAREHOUSE_IN_USE, WAREHOUSE_ACCESS_DENIED.
- [x] Extend OpenAPI generation and regenerate `openapi.json`.
- [x] Unit + integration tests (stores, settings, warehouses, grants, members, audit).
- [x] Run typecheck, lint, unit, integration, build.
- [x] Commit Phase 3 on `phase/3-stores-access`.

## Phase 4 - Inventory Ledger/Balances
- [x] Stock pools (lazy CENTRAL creation), warehouse stock, operator movements with no-negative and reserved-floor guards.
- [x] One-way CENTRAL -> WAREHOUSE tracking-mode switch via paired CORRECTION movements.
- [x] Warehouse transfers with paired TRANSFER_OUT/IN movements and unique reference.
- [x] Reconciliation report (API + `reconciliation` tick category), report-only.
- [x] Domain error codes: INSUFFICIENT_STOCK, TRACKING_MODE_MISMATCH, TRACKING_MODE_LOCKED, QUANTITY_OUT_OF_RANGE.
- [x] Extend OpenAPI generation and regenerate `openapi.json`.
- [x] Unit + integration tests (movements, concurrency, mode switch, transfers, drift).
- [x] Run typecheck, lint, unit, integration, build.
- [ ] Commit Phase 4.

## Phase 5 - Availability & Reservations
- [x] Availability endpoint (`GET /api/v1/stores/{storeId}/availability`: `onHand`/`reserved`/`available`/`trackingMode`/`asOf`).
- [x] Reservation create/list/get/fulfill/cancel with all-or-nothing create, partial fulfillment, and idempotent order/fulfillment references.
- [x] Shared lazy expiry + `expiries` tick sweeper (`SYSTEM` audit, `EXPIRED` reservation events).
- [x] Domain error codes: `PRODUCT_NOT_AVAILABLE_IN_STORE`, `RESERVATION_NOT_ACTIVE`, `RESERVATION_EXPIRED`, `FULFILLMENT_EXCEEDS_RESERVED`.
- [x] Extend OpenAPI generation and regenerate `openapi.json`.
- [x] Unit + integration tests (availability, create/replay/concurrency, central/warehouse fulfillment, cancel, lazy expiry, sweeper, zero reconciliation drift).

## Phase 6 - Auth/Credentials
- [x] Integration client/credential management, rotation, scopes.
- [x] Rate limits and idempotency middleware.
- [x] Machine integration runtime endpoints (`/api/v1/integration/*`).
- [x] Domain error codes: `RATE_LIMIT_EXCEEDED`, `IDEMPOTENCY_KEY_REQUIRED`, `INSUFFICIENT_SCOPE`, `CREDENTIAL_REVOKED`, `CREDENTIAL_EXPIRED`, `INTEGRATION_CLIENT_INACTIVE`, `INTEGRATION_CLIENT_ARCHIVED`.
- [x] Extend OpenAPI generation and regenerate `openapi.json`.
- [x] Unit + integration tests (clients, credentials, rotation, scopes, rate limits, idempotency, end-to-end routes).

## Phase 7 - Returns/Outbox/Webhooks
- [x] Returns endpoint (`POST/GET /api/v1/returns`, `GET /api/v1/returns/{returnId}`, `POST /api/v1/integration/returns` with `RESTOCK`/`WRITE_OFF` and `RETURN_RESTOCK` movements).
- [x] Outbox delivery, HMAC signatures (`X-Invexa-Signature`, 5m replay tolerance, dual-secret rotation grace), tick retry/dead-letter worker, commit-safe `publication_seq` pull feed, and admin replay.
- [x] Domain error codes: `INVALID_WEBHOOK_URL`, `WEBHOOK_ENDPOINT_INACTIVE`, `RETURN_FULFILLMENT_MISMATCH`.
- [x] Extend OpenAPI generation and regenerate `openapi.json`.
- [x] Unit + integration tests (HMAC/cursor/URL validation, returns, webhook delivery, retries/dead-letter, replay, pull feed).

## Phase 8 - Operations Hardening
- [x] Env-tunable rate limits, structured logging with secret redaction, and `http.request`/`tick.completed` telemetry.
- [x] Operational alerting helper (`emitAlert` + optional `ALERT_WEBHOOK_URL`) wired into tick failures, dead-letters, and reconciliation drift.
- [x] Operational metrics (`GET /api/v1/ops/metrics`) and audit log query (`GET /api/v1/ops/audit-logs`) endpoints for `OWNER`/`ADMIN`.
- [x] Vercel Cron `GET /api/internal/tick` support, `vercel.json`, `next.config.ts` security/`no-store` headers, and `openapi.json` regeneration.
- [x] Comprehensive `docs/OPERATIONS.md` (env table, observability, alert runbooks, Neon/pg_dump backup & restore, secret rotation, scaling path).
- [x] Unit + integration tests for logging redaction, alerts, rate-limit env overrides, ops metrics, audit logs, health, and cron tick.

## Phase 9 - ERP Integration
- [x] Inspect Grahok (`grahok-database-next/models`) and Pushtidhara (`pustidhara/models`) Mongoose schemas & constants.
- [x] Define `ErpAdapter` contract, field mappings, and concrete `grahok` / `pustidhara` (`pushtidhara` alias) adapters + payload preview APIs.
- [x] Implement `erp_product_mappings` admin CRUD/bulk-upsert APIs, `catalog:read` machine lookup/resolve APIs, and `audit_log` entries.
- [x] Add `ERP_ADAPTER_NOT_FOUND` / `EXTERNAL_PRODUCT_UNMAPPED` problem codes, regenerate `openapi.json`, and add unit + integration tests.

## Phase 10 - Migration/Import (Complete)
- [x] Dry-run & live import batches (`POST/GET /api/v1/integrations/clients/{clientId}/imports`, `GET .../imports/{batchId}`, `POST .../execute`, `POST .../cancel`) with `ErpAdapter` validation, atomic failure isolation, and `audit_log` + outbox events (`inventory.stock_adjusted`, `import.batch_completed`).
- [x] Product mapping resolution/upsert (`erp_product_mappings`), `store_products` price sync, and `CENTRAL`/`WAREHOUSE` `OPENING` stock movements with duplicate opening-stock guard (`skipExistingOpeningStock`) and `openingStockOverride` for negative legacy `inStock`.
- [x] Read-only `REPEATABLE READ` migration reconciliation report (`GET .../imports/{batchId}/reconciliation`) comparing legacy ERP prices/stock against Invexa mappings, `store_products`, projections, `OPENING` movements, and `checkVariantLedgerDrift`.
- [x] Add `IMPORT_BATCH_NOT_EXECUTABLE` / `IMPORT_BATCH_NOT_CANCELLABLE` problem codes, regenerate `openapi.json`, update docs (`API.md`, `ARCHITECTURE.md`, `DECISIONS.md`), and add unit + integration tests.

## Phase 11 - Frontend Control Plane
- [x] Prerequisite backend endpoints (`POST /api/v1/me/password`, `GET /api/v1/variants`, `GET /api/v1/inventory/balances`, `GET/POST/PATCH /api/v1/users`) + `openapi.json` regeneration.
- [x] Next.js 16.5 `src/proxy.ts`, Better Auth client/session gate (`React.cache` + `<Suspense>`), `/login`, and mandatory `/change-password` flow.
- [x] Collapsible `AppShell` (`AppSidebar`, `AppHeader`, Store Switcher, `Cmd+K` Command Palette, light/dark `ThemeProvider`) and shared UI toolkit (`apiFetch`, `VariantPicker`, `QuantityInput`, `MoneyInput`, `CursorPagination`, `SecretRevealDialog`, `ProblemAlert`, `ConfirmDialog`, `JsonViewer`).
- [x] Role-adaptive `/` Overview Dashboard, `/ops` metrics & alerts, and `/ops/audit-logs` diff explorer.
- [x] Global Catalog (`/catalog/products`, `/catalog/products/[productId]` + unit conversions, `/catalog/categories`, `/catalog/brands`, `/catalog/units`) and Store Product merchandising.
- [x] Stores (`/stores`, `/stores/[storeId]` tabbed workspace), `/warehouses`, and `/users`.
- [x] Inventory (`/inventory`, `/inventory/movements`, `/inventory/transfers`, `/inventory/reconciliation`), `/availability`, `/reservations`, `/reservations/[reservationId]`, and `/returns`.
- [x] Integrations (`/integrations`, `/integrations/[clientId]`, `/integrations/[clientId]/imports/[batchId]`, `/integrations/adapters`) and `/outbox` events/deliveries replay.
- [x] Verified `pnpm typecheck`, `pnpm lint`, `pnpm test` (81 unit tests), and `pnpm build` (61 routes with `cacheComponents` & `partialPrefetching`).

## Blockers / Prerequisites
- [!] HYBRID reservation policy semantics remain deferred unless real order lifecycle conditions require mid-fulfillment partial-expiry rules.
- [!] Vercel Hobby cron limits mean lazy expiry is mandatory; sweeper is backstop.
- [!] Private free GitHub repo may not enforce required status checks.
- [!] No GitHub remote configured in local repo yet (Phase 1 task).
