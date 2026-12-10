# Invexa Operations Runbook

## 1. Deployment Topology & Environment Variables

- **Application**: Next.js 16.5.1 App Router deployed on Vercel Hobby (Node 22 LTS in CI, Node 20+ local).
- **Database**: PostgreSQL 18 (Neon pooled connection via `DATABASE_URL`; unpooled/direct connection via `DIRECT_DATABASE_URL` for Drizzle migrations and `pg_dump`).
- **Scheduled Background Dispatcher**: `vercel.json` configures a daily Vercel Cron (`0 3 * * *` UTC) calling `GET /api/internal/tick` with `Authorization: Bearer $CRON_SECRET`.
- **Correctness Guarantee**: Vercel Hobby permits daily cron cadence only. Reservation expiry uses lazy expiry on relevant reads/writes (`availability`, `reservations`, `fulfill`, `cancel`), and webhooks attempt best-effort post-commit delivery; the tick sweeper is a durable backstop.

### Environment Variables

| Variable | Required | Default | Sensitive | Purpose |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | No | Runtime mode (`development` / `test` / `production`). |
| `DATABASE_URL` | Yes | — | Yes | Pooled PostgreSQL 18 connection string (`postgres.js`, `prepare: false`). |
| `DIRECT_DATABASE_URL` | Recommended | — | Yes | Direct (unpooled) PostgreSQL URL for `drizzle-kit migrate` and `pg_dump`. |
| `APP_URL` | No | `http://localhost:3000` | No | Canonical server URL. |
| `BETTER_AUTH_URL` | No | `APP_URL` | No | Better Auth base URL. |
| `BETTER_AUTH_SECRET` | Yes | — | Yes | >= 32-char random secret for signing Better Auth cookies/tokens. |
| `CRON_SECRET` | Prod Yes | — | Yes | Bearer token authenticating `GET/POST /api/internal/tick`. |
| `LOG_LEVEL` | No | `info` | No | Structured log threshold (`debug`, `info`, `warn`, `error`). |
| `TICK_MAX_JOBS` | No | `50` | No | Max outbox jobs claimed per tick invocation (1–500). |
| `TICK_MAX_DURATION_MS` | No | `20000` | No | Soft duration budget (ms) per tick invocation (1–60000). |
| `RATE_LIMIT_INTEGRATION_GENERAL_PER_MIN` | No | `300` | No | Fixed-window per-minute limit for `integration_general` endpoints. |
| `RATE_LIMIT_INTEGRATION_STOCK_CHANGING_PER_MIN` | No | `60` | No | Fixed-window per-minute limit for `integration_stock` endpoints. |
| `RATE_LIMIT_DASHBOARD_PER_MIN` | No | `600` | No | Fixed-window per-minute limit for authenticated dashboard session users. |
| `ALERT_WEBHOOK_URL` | No | — | Yes | Optional HTTP(S) webhook URL (e.g. Slack/PagerDuty/Discord relay) receiving `alert.triggered` JSON payloads. |
| `OWNER_EMAIL` / `OWNER_PASSWORD` / `OWNER_NAME` | Seed only | — | Yes | Initial owner bootstrap (`pnpm db:seed-owner`). |
| `ALLOW_OWNER_SEED` | Seed only | `false` | No | Must be `true` to run `pnpm db:seed-owner` when `NODE_ENV=production`. |

---

## 2. Structured Logging, Request Correlation & Secret Redaction

All logs are emitted as single-line JSON to stdout/stderr via `src/server/logger.ts`:

```json
{
  "level": "info",
  "message": "http.request",
  "time": "2026-12-10T00:00:00.000Z",
  "requestId": "01J...",
  "method": "POST",
  "path": "/api/v1/integration/reservations",
  "status": 201,
  "durationMs": 42
}
```

### Standard Log Events
- `http.request`: Emitted on every `/api/v1/*` request handled by `handleApi`. Logged at `info` for <500 (except `429` at `warn`) and `error` for `>=500`.
- `tick.completed`: Emitted at the end of `GET/POST /api/internal/tick` with `{ requestId, method, categories, processed, failed, deadLettered, remaining, durationMs }`.
- `tick.category_failed`: Logged at `error` if a tick category throws.
- `inventory.drift_detected` / `inventory.reconciliation_drift`: Logged at `warn` when ledger vs projection drift is detected.
- `alert.triggered` / `alert.webhook_failed`: Logged when operational alerts fire or `ALERT_WEBHOOK_URL` delivery fails.
- `api.unhandled_error`: Logged at `error` when an unexpected exception maps to `500 INTERNAL_ERROR`.

### Secret Redaction (Defence in Depth)
`logger` automatically redacts context objects via `redactContext()` and `redactString()`:
- Any key matching `/password|secret|token|authorization|api[_-]?key|key[_-]?hash|cookie|credential|private[_-]?key/i` becomes `"[REDACTED]"`.
- Strings matching `invx_<12-hex>.<secret>` become `"invx_[REDACTED]"`.
- Strings matching `Bearer <token>` become `"Bearer [REDACTED]"`.
- `Error` instances serialize only `{ name, message }` (redacted) so stack traces and internals do not leak into client responses or logs.

### Request Correlation & Security Headers
- Every `/api/v1/*` and `/api/internal/tick` response echoes `X-Request-Id` (client-supplied or generated ULID) for tracing against `http.request` logs and `audit_log.request_id`.
- `next.config.ts` sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and `Cache-Control: no-store` on `/api/*`.
- **Log Drain**: Configure a Vercel Log Drain (or Better Stack / Axiom / Datadog integration) in production to retain structured JSON logs beyond Vercel Hobby's short runtime log buffer.

---

## 3. Health Checks, Operational Metrics & Audit Trail

### `GET /api/v1/health` (Unauthenticated)
- Executes `SELECT 1` against PostgreSQL and returns `{ status: "ok", database: "ok", timestamp, durationMs }` (`200`, `Cache-Control: no-store`), or `503 SERVICE_UNAVAILABLE` (`application/problem+json`) if the DB is unreachable.
- Wire external uptime monitors (e.g. Better Stack / UptimeRobot / Checkly) to poll `GET /api/v1/health` every 1–5 minutes and alert on consecutive non-200 responses.

### `GET /api/v1/ops/metrics` (`OWNER` / `ADMIN`)
Returns a point-in-time operational snapshot with computed `status` (`"ok" | "degraded" | "critical"`) and triggered `alerts[]`:
- `database`: `{ reachable, queryLatencyMs }`
- `outbox`: `{ pendingCount, dueNowCount, deadLetterCount, oldestPendingAgeSeconds }`
- `reservations`: `{ openCount, overdueCount }`
- `inventory`: `{ totalPools, centralPools, warehousePools, activeWarehouses, activeStores }`
- `integrations`: `{ activeClients, activeCredentials, expiringCredentials24h, activeWebhookEndpoints, idempotencyKeysActive, idempotencyKeysExpired, rateLimitHitsLastHour }`

### `GET /api/v1/ops/audit-logs` (`OWNER` / `ADMIN`)
- Cursor-paginated reader over the append-only `audit_log` table ordered `(created_at DESC, id DESC)`.
- Supports filtering by `actorType` (`USER` | `INTEGRATION` | `SYSTEM`), `actorId`, `action`, `entityType`, `entityId`, and `requestId`.

### `GET /api/v1/inventory/reconciliation` (`OWNER` / `ADMIN`)
- Read-only `REPEATABLE READ` comparison between append-only `stock_movements` / `reservation_events` ledgers and `stock_pools` / `warehouse_stock` projections. Never auto-corrects drift.

---

## 4. Alerting Thresholds & Incident Runbooks

### Alert Catalog & Thresholds

| Code | Severity | Default Threshold | Trigger Source |
| --- | --- | --- | --- |
| `OUTBOX_DEAD_LETTERS` | `critical` | `deadLetterCount >= 1` (or `deadLettered > 0` in tick) | `ops/metrics` & `tick` |
| `INVENTORY_DRIFT_DETECTED` | `critical` | `driftCount >= 1` | `tick` (`reconciliation`) |
| `TICK_CATEGORY_FAILED` | `critical` | Any unhandled exception in tick category | `tick` |
| `OUTBOX_BACKLOG_LAG` | `warning` / `critical` | `oldestPendingAgeSeconds >= 300` (warn) / `>= 1800` (crit) | `ops/metrics` |
| `OUTBOX_DUE_BACKLOG` | `warning` | `dueNowCount >= 50` | `ops/metrics` |
| `RESERVATIONS_OVERDUE` | `warning` | `overdueCount >= 25` | `ops/metrics` |
| `CREDENTIALS_EXPIRING_SOON` | `warning` | `expiringCredentials24h >= 1` | `ops/metrics` |
| `IDEMPOTENCY_CLEANUP_LAG` | `warning` | `idempotencyKeysExpired >= 1000` | `ops/metrics` |

### Incident Runbooks

#### A. Database Unreachable (`GET /api/v1/health` returns `503`)
1. Check Neon / PostgreSQL provider status and connection pooler metrics.
2. Verify `DATABASE_URL` in Vercel environment settings matches the active Neon endpoint/branch.
3. Check for connection exhaustion or long-running locks (`pg_stat_activity`).
4. If the primary branch is corrupted, follow Section 5 (Restore) before re-enabling write traffic.

#### B. Inventory Reconciliation Drift (`INVENTORY_DRIFT_DETECTED`)
1. Run `GET /api/v1/inventory/reconciliation` (paginate with `cursor`) to inspect exact `variantId`, `driftKind` (`POOL_ON_HAND`, `WAREHOUSE_ON_HAND`, `RESERVED`, `RESERVED_EXCEEDS_ON_HAND`), ledger sum, and projection value.
2. Inspect `audit_log` via `GET /api/v1/ops/audit-logs?entityType=stock_pool&entityId=<variantId>` and `stock_movements` / `reservation_events` for the variant.
3. **Never** manually `UPDATE stock_pools` or `warehouse_stock` without root-cause analysis. Once root cause is identified, correct via an audited `CORRECTION` movement or an explicit database repair script reviewed by engineering.

#### C. Outbox Dead-Letters or Backlog Lag (`OUTBOX_DEAD_LETTERS`, `OUTBOX_BACKLOG_LAG`, `OUTBOX_DUE_BACKLOG`)
1. Query `GET /api/v1/outbox/deliveries?status=DEAD_LETTER` (or `FAILED`) to inspect `responseStatus` and `error`.
2. Confirm whether the downstream ERP webhook endpoint is down, returning non-2xx, or rejecting signatures (check `rotate-secret` 24h grace window).
3. If the endpoint URL changed, update via `PATCH /api/v1/integrations/clients/{clientId}/webhooks/{webhookId}`.
4. Once the receiver is healthy, replay via `POST /api/v1/outbox/deliveries/{deliveryId}/replay` or `POST /api/v1/outbox/events/{eventId}/replay`.
5. If deliveries are merely queued (`dueNowCount > 0`), trigger `POST /api/internal/tick` with `{"categories":["outbox"]}` using `$CRON_SECRET`.

#### D. Overdue Reservations (`RESERVATIONS_OVERDUE`)
1. Lazy expiry automatically transitions due reservations when touched by availability/reservation endpoints.
2. To clear backlog immediately, run `POST /api/internal/tick` with `{"categories":["expiries"]}` (repeat while `remaining > 0`).

#### E. Expiring Integration Credentials (`CREDENTIALS_EXPIRING_SOON`)
1. Identify the client via `GET /api/v1/integrations/clients` and list its credentials (`GET /api/v1/integrations/clients/{clientId}/credentials`).
2. Rotate with a zero-downtime grace window: `POST /api/v1/integrations/clients/{clientId}/credentials/{credentialId}/rotate` with `gracePeriodSeconds` (e.g. `86400`), distribute the new `apiKey` to the ERP securely, and verify `lastUsedAt` advances on the new credential.

#### F. Rate-Limit Spikes (`http.request` `status: 429`)
1. Inspect `http.request` logs for `path` and `requestId`, and check `rateLimitHitsLastHour` in `GET /api/v1/ops/metrics`.
2. Determine if an ERP client is in a retry loop (verify `Idempotency-Key` usage and backoff) or legitimately exceeding traffic limits.
3. If legitimate growth, raise `RATE_LIMIT_INTEGRATION_GENERAL_PER_MIN`, `RATE_LIMIT_INTEGRATION_STOCK_CHANGING_PER_MIN`, or `RATE_LIMIT_DASHBOARD_PER_MIN` in Vercel env vars and redeploy.

---

## 5. Backup & Restore Procedures

### Targets
- **RPO (Recovery Point Objective)**: <= 5 minutes with Neon PITR (Point-in-Time Recovery); <= 24 hours with daily `pg_dump` snapshots.
- **RTO (Recovery Time Objective)**: <= 30 minutes via Neon branch restore; <= 60 minutes via `pg_restore` into a fresh Postgres 18 database.

### Option A: Neon Managed Backups / PITR (Recommended)
1. **Pre-migration snapshot**: Before running any migration against staging or production (and only after human approval per D-015), create a named Neon branch or record the exact UTC timestamp.
2. **Point-in-Time Restore**:
   - In Neon Console, create a new branch from `main` at the target timestamp/LSN prior to the incident.
   - Verify data integrity on the restored branch (`SELECT count(*) FROM stock_movements;`, run reconciliation).
   - Either swap the primary branch or update `DATABASE_URL` / `DIRECT_DATABASE_URL` in Vercel and redeploy.

### Option B: Logical Backup & Restore (`pg_dump` / `pg_restore`)
Always use `DIRECT_DATABASE_URL` (unpooled) rather than the PgBouncer/pooled `DATABASE_URL`.

**Create compressed custom-format backup:**
```bash
pg_dump "$DIRECT_DATABASE_URL" \
  --format=custom \
  --no-owner \
  --no-privileges \
  --file="invexa-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

**Restore into a clean PostgreSQL 18 database:**
```bash
createdb invexa_restore
pg_restore \
  --dbname="$TARGET_DIRECT_DATABASE_URL" \
  --no-owner \
  --no-privileges \
  --exit-on-error \
  invexa-YYYYMMDDTHHMMSSZ.dump
```

### Post-Restore Verification Checklist
1. Verify schema migrations table (`drizzle.__drizzle_migrations`) matches `drizzle/` in Git.
2. Start/point the app and call `GET /api/v1/health` -> expect `200` with `database: "ok"`.
3. Call `GET /api/v1/ops/metrics` as `OWNER` -> verify `database.reachable: true` and review `outbox` / `reservations` counts.
4. Run full inventory reconciliation (`GET /api/v1/inventory/reconciliation` across all pages) -> confirm `drift: []`.
5. Run `POST /api/internal/tick` with `{"categories":["expiries","cleanup"]}` to clear any expired reservations/keys accumulated since the backup timestamp.

### Restore Drill Cadence
Run a restore drill into an isolated staging/local Postgres 18 instance quarterly (and prior to major schema changes) and record the measured RTO and reconciliation result.

---

## 6. Secret & Credential Rotation

| Secret | Rotation Procedure | Impact |
| --- | --- | --- |
| `CRON_SECRET` | Generate a new 32+ byte random string, update Vercel env var, redeploy; update any external cron caller. | Brief mismatch window during deploy unless coordinated outside cron schedule. |
| `BETTER_AUTH_SECRET` | Rotate in Vercel env var and redeploy. | Invalidates active Better Auth sessions; dashboard users must sign in again. |
| `DATABASE_URL` / `DIRECT_DATABASE_URL` | Rotate DB role password in Neon, update Vercel env vars immediately, redeploy. | Brief connection failure between DB password change and redeploy unless dual-role rotation is used. |
| Integration API keys | Use `POST /api/v1/integrations/clients/{clientId}/credentials/{credentialId}/rotate` with `gracePeriodSeconds` (e.g. `86400`). | Zero downtime when ERP switches to new key within grace window. |
| Webhook signing secrets | Use `POST /api/v1/integrations/clients/{clientId}/webhooks/{webhookId}/rotate-secret`. | Zero downtime; Invexa signs both current and previous secrets for 24 hours. |

---

## 7. Safe Migrations & Scaling Path

- **Migrations (D-015)**: All migrations in `drizzle/` are additive and manually reviewed. Never apply migrations to staging/production without human approval and a pre-migration backup.
- **Scaling Beyond Vercel Hobby**:
  - Vercel Hobby limits cron frequency to once per day (`0 3 * * *` in `vercel.json`) and short function execution windows.
  - To increase tick frequency (e.g. every 1–5 minutes) without changing application code:
    1. Upgrade to Vercel Pro and change `vercel.json` schedule (e.g. `*/5 * * * *`), **or**
    2. Trigger `POST /api/internal/tick` from an external scheduler (GitHub Actions / cron-job / Cloud Scheduler) with `Authorization: Bearer $CRON_SECRET`.
  - If traffic or outbox volume outgrows serverless ticks, move `runCategory` execution into a dedicated Node worker using the same `src/modules/*` services and `FOR UPDATE SKIP LOCKED` claims.
