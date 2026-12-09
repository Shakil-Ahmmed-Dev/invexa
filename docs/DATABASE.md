# Invexa Database Design (Phase 1)

## Engine / Conventions
- PostgreSQL 18, UUIDv7 IDs (app-generated string/uuid columns), `timestamptz` UTC.
- Quantities: `NUMERIC(18,3)`, canonical base unit only, `_quantity` suffix.
- Money: `BIGINT` minor units, `_minor_units` suffix; currency from `store_settings.currency_code` with ISO 4217 metadata precision.
- Naming: snake_case plural tables; singular enum types.
- Append-only ledgers: no UPDATE/DELETE path in app; DB triggers restrict updates/deletes where practical.

## Better Auth Tables (Drizzle-owned)
- `user`, `session`, `account`, `verification` (Better Auth core schema), created/modified only by Drizzle migrations.
- Auth identity separate from app authorization.

## Identity / Platform
- `user_store_access(user_id -> user ON DELETE RESTRICT, store_id -> stores ON DELETE RESTRICT, role)` unique `(user_id, store_id)`.
- `stores(status, archived_at, archived_by, name, ...)`.
- `store_settings(store_id PK/FK UNIQUE, reservation_policy_type, automatic_reservation_ttl_seconds, currency_code, timezone, stock_cache_duration_seconds, webhook_retry_config, reconciliation_config, extras jsonb)`.
- `integration_clients(store_id UNIQUE, name, erp_key, status, ...)`; `integration_credentials(client_id, key_prefix, key_hash, scopes, last_used_at, expires_at, revoked_at, ...)`.
- `webhook_endpoints(client_id, url, status, signing_secret, previous_signing_secret, secret_rotated_at, ...)` with one active endpoint per client via partial unique index.
- `idempotency_keys(credential_id, idempotency_key, request_hash, status, response_snapshot, expires_at, ...)` PK `(credential_id, idempotency_key)`.
- `rate_limit_counters(identity_type, identity_id, bucket, window_start, count)` PK composite; index on window_start for cleanup.
- `audit_log(id, actor_type, actor_id, action, entity_type, entity_id, before, after, request_id, ip, created_at)` append-only.

## Catalog
- `categories(id, parent_id self FK, name, slug, status, ...)`; cycle prevention: application path check + DB FK/self constraint where practical.
- `brands(id, name, slug, status, ...)`.
- `products(id, name, slug, description, image_url, category_id, brand_id, measurement_dimension, status, ...)`; no price fields.
- `product_variants(id, product_id, sku, barcode, base_unit, measurement_dimension, status, ...)`; no price fields.
- `units(code PK, name, dimension, ...)`: units are dimension-tagged only. Conversion factors are per variant in `variant_unit_conversions(variant_id, unit_code, factor_to_base NUMERIC(18,3), ...)`, UNIQUE `(variant_id, unit_code)`, positive factor, dimension compatibility enforced in the service; the base-unit conversion is implicit and is not stored.
- `store_products(store_id, variant_id, enabled BOOLEAN NOT NULL DEFAULT FALSE, price_minor_units BIGINT NULL, title NULL, description NULL, image_url NULL, ...)` UNIQUE `(store_id, variant_id)`; NULL means inherit descriptive fields; price is store-only; enabled requires non-null valid price.

## Warehouses / Inventory
- `warehouses(id, name, code, status, timezone, ...)`.
- `store_warehouse_access(store_id, warehouse_id, priority, is_default, revoked_at, ...)` PK `(store_id, warehouse_id)`.
- `stock_pools(variant_id PK, tracking_mode ENUM CENTRAL|WAREHOUSE, on_hand_quantity NULL, reserved_quantity, updated_at)`. CHECK `reserved_quantity >= 0`, `on_hand_quantity IS NULL OR on_hand_quantity >= reserved_quantity`. This row is the per-variant lock anchor.
- `warehouse_stock(warehouse_id, variant_id, on_hand_quantity, ...)` PK `(warehouse_id, variant_id)`, CHECK on_hand >= 0. Only authoritative in WAREHOUSE mode.
- `stock_movements(id ULID, variant_id, warehouse_id NULL, movement_type ENUM, quantity_delta NUMERIC(18,3) signed, quantity_before, quantity_after, source_type, source_id, reason_code, note, actor_id, idempotency_reference, created_at)` append-only.
- `warehouse_transfers(id, from_warehouse_id, to_warehouse_id, variant_id, quantity_quantity, status, reference, ...)`; paired TRANSFER_OUT/IN movements; WAREHOUSE mode only.

## Reservations / Events / Fulfillment
- `reservations(id, store_id, external_order_id, status, policy_snapshot, ttl_snapshot_seconds, expires_at, requested_at, created_by, ...)` UNIQUE `(store_id, external_order_id)`.
- `reservation_items(id, reservation_id, variant_id, requested_quantity, fulfilled_quantity, released_quantity, status, ...)`.
- `reservation_events(id, reservation_item_id, event_type ENUM RESERVED|FULFILLED|RELEASED|EXPIRED, quantity_quantity, reserved_before, reserved_after, related_stock_movement_id NULL, source_type, source_id, actor_id, created_at)` append-only.
- `reservation_fulfillments(id, reservation_id, external_reference, warehouse_id NULL, fulfilled_at, actor_id, ...)`; unique external reference per store.
- `stock_returns(id, store_id, variant_id, quantity_quantity, disposition ENUM RESTOCK|WRITE_OFF, source order/fulfillment refs, reason_code, note, actor_id, created_at)` append-only records; no state machine.

## ERP / Outbox
- `erp_product_mappings(client_id, external_product_id, variant_id, external_sku, barcode, mapping_source, status, ...)` UNIQUE `(client_id, external_product_id)`.
- `import_batches(id, client_id, dry_run, status, started_at, finished_at, ...)`; `import_batch_items`, `import_validation_results` with repeatable/idempotent keys.
- `outbox_events(id ULID, publication_seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE, event_type, version, occurred_at, store_id, payload JSONB, status, created_at)`; pull feed cursor uses `publication_seq`.
- `outbox_deliveries(id, event_id, endpoint_id, attempt, status, next_attempt_at, response_status, error, leased_until, dead_lettered_at, created_at)`.

## Critical Constraints / Guarantees
- `on_hand_quantity >= 0`, `reserved_quantity >= 0`, and (central mode) `reserved_quantity <= stock_pools.on_hand_quantity`; warehouse mode enforces `reserved <= sum(warehouse_stock)` in a locked transaction.
- `stock_movements.quantity_delta` may be negative (outflows); `quantity_before` and `quantity_after` must stay `>= 0` and satisfy `before + delta = after`.
- Foreign keys with `ON DELETE RESTRICT` for referenced business entities.
- Append-only tables `stock_movements`, `reservation_events`, `stock_returns`, `audit_log`, `outbox_events` are protected by `BEFORE UPDATE OR DELETE` triggers (`invexa_reject_mutation`); no application update/delete paths.
- Idempotency replay, dead-letter/lock columns and delivery attempts exist for Phase 2+; schema is in place now.
- Reconciliation recomputes from ledgers and reports drift; never silently fixes it.
