# Invexa PRD (Phase 1 Foundation)

## Summary
Invexa is a standalone, centralized inventory management platform for one business group serving multiple ERP applications (initially Grahok and Pushtidhara). Invexa is the authoritative system for global products/variants, store product configuration, warehouse inventory, stock movements, reservations, and availability. Existing ERPs remain authoritative for customers, orders, payments, couriers, and historical business records.

This Phase 1 deliverable establishes the verified repository baseline, architecture documents, database/auth/API foundation, CI, and a reviewable initial schema migration. No business inventory endpoints are implemented in Phase 1.

## Goals
- Preserve existing ERP data and historical references.
- Provide a modular, API-first Next.js 16 application deployable on Vercel Hobby.
- Use PostgreSQL 18 as the durable source of truth with Drizzle ORM and reviewed SQL migrations.
- Support single-organization operations with stores, warehouses, and per-store ERP integrations.
- Enforce inventory correctness through DB constraints, transactions, append-only ledgers, idempotency, and auditability.
- Provide a foundation for inbound ERP REST APIs and outbound webhooks via a Postgres outbox processed by a protected tick endpoint.

## Non-Goals (Phase 1)
- No product/variant CRUD APIs.
- No store-product configuration endpoints.
- No inventory movement, adjustment, transfer, reservation, fulfillment, or return business endpoints.
- No ERP import/mapping execution.
- No webhook delivery worker beyond the tick scaffold and schema/outbox foundations.
- No Redis, no external queue, no dedicated long-running worker.

## Users / Actors
- **Owner/Admin**: global access; manages users, stores, warehouses, settings, integrations.
- **Store Manager**: scoped to assigned stores; operational inventory actions (future phases).
- **Viewer**: scoped read-only access (future phases).
- **ERP Integration Client**: machine credential scoped to one store; calls versioned APIs.
- **System (tick)**: authenticated internal caller for bounded background processing.

## Core Domain Decisions
- **Tenancy**: single organization; stores/warehouses first-class; one store = one ERP integration.
- **Catalog**: products + variants; stock and reservations at variant level; hierarchical categories; brands.
- **Inventory mode**: platform default `CENTRAL` (global pool per variant, warehouse-independent reservations). `WAREHOUSE` mode additive later via explicit audited migration.
- **Balances/ledgers**: immutable `stock_movements` and `reservation_events`; `stock_pools` is per-variant lock anchor/reserved projection; `warehouse_stock` used in warehouse mode.
- **Reservations**: order-bound, all-or-nothing atomic create, idempotent, partial fulfillment, explicit cancellation, lazy expiry + sweeper. Default policy `MANUAL`; `AUTOMATIC` uses 60-minute TTL snapshot when enabled; `HYBRID` schema-ready but rejected until defined.
- **Pricing**: store-only selling price in `store_products.price_minor_units` (BIGINT minor units); currency from `store_settings.currency_code`; enable requires valid price; no global/variant price fallback.
- **Numbers**: quantities `NUMERIC(18,3)` in canonical base unit; decimal-safe arithmetic (`decimal.js`); money `BIGINT` minor units; no floats.
- **API**: `/api/v1`, JSON, Zod source-of-truth schemas, generated OpenAPI committed, RFC 9457 problem+json errors with stable `code`, cursor pagination with hard max limit.
- **Auth**: Better Auth DB sessions for humans; per-store integration credentials (hashed, shown once) for machines.
- **Background**: Postgres outbox/jobs claimed with `FOR UPDATE SKIP LOCKED`, leases, retries/backoff, dead-letter; protected `/api/internal/tick` (20s/50 jobs).
- **Webhooks**: HMAC-SHA256 over `timestamp.rawBody`, 5-minute replay tolerance, ULID event IDs, commit-safe publication sequence cursor, pull feed and admin replay.

## Phase 1 Scope
- Docs: PRD, ARCHITECTURE, DATABASE, API, DECISIONS, CHECKLIST.
- Tooling: pnpm, TypeScript strict, ESLint, Vitest, Testcontainers/service Postgres, GitHub Actions.
- DB: Drizzle config, migrations, full foundational schema, constraints/indexes.
- Auth: Better Auth schema owned by Drizzle migrations; owner seed; login/session baseline.
- API foundation: health, me, internal tick auth contract, problem+json errors, request IDs.
- Security baseline: env validation, secret handling, no secrets in logs.

## Phase 2 Scope
- Catalog services/APIs: categories (hierarchy + cycle rejection), brands, units, products, variants.
- Per-variant unit conversions with dimension checks and implicit base-unit conversion.
- Store product overrides (`store_products`) with store-only price; effective product merge reused by API and dashboard.
- Global catalog writes restricted to OWNER/ADMIN; store endpoints require store-scoped access (global admins bypass).
- Cursor pagination, stable problem codes, generated OpenAPI for every catalog endpoint.
- Integration tests for catalog, store overrides, pricing precision, pagination, and authorization.

## Phase 3 Scope
- Store lifecycle (create with settings, rename, archive/unarchive) and store settings management.
- Warehouse lifecycle (create, update, archive guarded by on-hand stock).
- Store-warehouse grants with priority, a single default, soft revoke, and a fulfillment access check.
- Store membership (`user_store_access`) management; scoped RBAC for reads; OWNER/ADMIN for platform administration.
- Transactional audit log entries for every administrative mutation.

## Phase 4 Scope
- Lazily created per-variant stock pools; CENTRAL and WAREHOUSE on-hand projections maintained alongside append-only `stock_movements`.
- Operator movements (opening, adjustment, write-off, correction) with no-negative and reserved-floor guards.
- One-way, audited CENTRAL -> WAREHOUSE tracking-mode switch.
- Warehouse-to-warehouse transfers with paired TRANSFER_OUT/IN movements.
- Read-only reconciliation report (API + tick category) comparing ledgers with projections.

## Risks
- Better Auth + Next 16.5.1 + Drizzle/Postgres compatibility must be verified before coding around assumptions.
- Vercel Hobby limits cron/background processing; correctness uses lazy expiry and transactional outbox.
- Private GitHub repo may not enforce required status checks on free plan.
- Initial schema migration is highest-risk deliverable and requires manual SQL review and fresh-DB verification.

## Success Criteria
Phase 1 is done only when the approved Phase 1 acceptance criteria are met, including reviewed migrations applied to a fresh local DB, docs matching schema, auth/health/me/tick working, and CI green.
