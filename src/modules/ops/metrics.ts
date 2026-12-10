import { getSql } from "@/server/db";
import type { OpsAlertDtoShape, OpsMetricsDtoShape } from "./schemas";

export interface OpsAlertThresholds {
  outboxDeadLetterCritical: number;
  outboxPendingAgeWarningSeconds: number;
  outboxPendingAgeCriticalSeconds: number;
  outboxDueBacklogWarning: number;
  reservationsOverdueWarning: number;
  credentialsExpiring24hWarning: number;
  idempotencyExpiredWarning: number;
}

export const DEFAULT_OPS_ALERT_THRESHOLDS: OpsAlertThresholds = {
  outboxDeadLetterCritical: 1,
  outboxPendingAgeWarningSeconds: 300,
  outboxPendingAgeCriticalSeconds: 1800,
  outboxDueBacklogWarning: 50,
  reservationsOverdueWarning: 25,
  credentialsExpiring24hWarning: 1,
  idempotencyExpiredWarning: 1000,
};

export interface OpsMetricCounts {
  outbox: OpsMetricsDtoShape["outbox"];
  reservations: OpsMetricsDtoShape["reservations"];
  integrations: OpsMetricsDtoShape["integrations"];
}

/**
 * Pure threshold evaluator for operational health status and alerts.
 */
export function evaluateOpsAlerts(
  snapshot: OpsMetricCounts,
  thresholds: OpsAlertThresholds = DEFAULT_OPS_ALERT_THRESHOLDS,
): { status: "ok" | "degraded" | "critical"; alerts: OpsAlertDtoShape[] } {
  const alerts: OpsAlertDtoShape[] = [];

  if (snapshot.outbox.deadLetterCount >= thresholds.outboxDeadLetterCritical) {
    alerts.push({
      code: "OUTBOX_DEAD_LETTERS",
      severity: "critical",
      message: "One or more outbox deliveries have been dead-lettered.",
      value: snapshot.outbox.deadLetterCount,
      threshold: thresholds.outboxDeadLetterCritical,
    });
  }

  const oldestAge = snapshot.outbox.oldestPendingAgeSeconds;
  if (oldestAge !== null) {
    if (oldestAge >= thresholds.outboxPendingAgeCriticalSeconds) {
      alerts.push({
        code: "OUTBOX_BACKLOG_LAG",
        severity: "critical",
        message: "Oldest pending outbox delivery exceeds critical lag threshold.",
        value: oldestAge,
        threshold: thresholds.outboxPendingAgeCriticalSeconds,
      });
    } else if (oldestAge >= thresholds.outboxPendingAgeWarningSeconds) {
      alerts.push({
        code: "OUTBOX_BACKLOG_LAG",
        severity: "warning",
        message: "Oldest pending outbox delivery exceeds warning lag threshold.",
        value: oldestAge,
        threshold: thresholds.outboxPendingAgeWarningSeconds,
      });
    }
  }

  if (snapshot.outbox.dueNowCount >= thresholds.outboxDueBacklogWarning) {
    alerts.push({
      code: "OUTBOX_DUE_BACKLOG",
      severity: "warning",
      message: "Outbox deliveries due now exceed warning threshold.",
      value: snapshot.outbox.dueNowCount,
      threshold: thresholds.outboxDueBacklogWarning,
    });
  }

  if (snapshot.reservations.overdueCount >= thresholds.reservationsOverdueWarning) {
    alerts.push({
      code: "RESERVATIONS_OVERDUE",
      severity: "warning",
      message: "Overdue open reservations awaiting expiry exceed threshold.",
      value: snapshot.reservations.overdueCount,
      threshold: thresholds.reservationsOverdueWarning,
    });
  }

  if (
    snapshot.integrations.expiringCredentials24h >=
    thresholds.credentialsExpiring24hWarning
  ) {
    alerts.push({
      code: "CREDENTIALS_EXPIRING_SOON",
      severity: "warning",
      message: "One or more active integration credentials expire within 24 hours.",
      value: snapshot.integrations.expiringCredentials24h,
      threshold: thresholds.credentialsExpiring24hWarning,
    });
  }

  if (
    snapshot.integrations.idempotencyKeysExpired >=
    thresholds.idempotencyExpiredWarning
  ) {
    alerts.push({
      code: "IDEMPOTENCY_CLEANUP_LAG",
      severity: "warning",
      message: "Expired idempotency keys awaiting cleanup exceed threshold.",
      value: snapshot.integrations.idempotencyKeysExpired,
      threshold: thresholds.idempotencyExpiredWarning,
    });
  }

  const hasCritical = alerts.some((a) => a.severity === "critical");
  const status = hasCritical
    ? "critical"
    : alerts.length > 0
      ? "degraded"
      : "ok";

  return { status, alerts };
}

/**
 * Collect read-only operational metrics from PostgreSQL and evaluate alerts.
 */
export async function collectOpsMetrics(
  thresholds: OpsAlertThresholds = DEFAULT_OPS_ALERT_THRESHOLDS,
): Promise<OpsMetricsDtoShape> {
  const sql = getSql();
  const startedAt = Date.now();

  const [outboxRow] = await sql<
    {
      pending_count: number;
      due_now_count: number;
      dead_letter_count: number;
      oldest_pending_age_seconds: number | null;
    }[]
  >`
    select
      count(*) filter (where "status" in ('PENDING', 'FAILED'))::int as pending_count,
      count(*) filter (where "status" in ('PENDING', 'FAILED') and "next_attempt_at" <= now())::int as due_now_count,
      count(*) filter (where "status" = 'DEAD_LETTER')::int as dead_letter_count,
      (
        case
          when min("created_at") filter (where "status" in ('PENDING', 'FAILED')) is null then null
          else greatest(
            0,
            floor(extract(epoch from (now() - min("created_at") filter (where "status" in ('PENDING', 'FAILED')))))
          )::int
        end
      ) as oldest_pending_age_seconds
    from "outbox_deliveries"
  `;

  const [reservationRow] = await sql<
    { open_count: number; overdue_count: number }[]
  >`
    select
      count(*) filter (where "status" in ('ACTIVE', 'PARTIALLY_FULFILLED'))::int as open_count,
      count(*) filter (
        where "status" in ('ACTIVE', 'PARTIALLY_FULFILLED')
          and "expires_at" is not null
          and "expires_at" <= now()
      )::int as overdue_count
    from "reservations"
  `;

  const [inventoryRow] = await sql<
    {
      total_pools: number;
      central_pools: number;
      warehouse_pools: number;
      active_warehouses: number;
      active_stores: number;
    }[]
  >`
    select
      (select count(*)::int from "stock_pools") as total_pools,
      (select count(*)::int from "stock_pools" where "tracking_mode" = 'CENTRAL') as central_pools,
      (select count(*)::int from "stock_pools" where "tracking_mode" = 'WAREHOUSE') as warehouse_pools,
      (select count(*)::int from "warehouses" where "status" = 'ACTIVE') as active_warehouses,
      (select count(*)::int from "stores" where "status" = 'ACTIVE') as active_stores
  `;

  const [integrationRow] = await sql<
    {
      active_clients: number;
      active_credentials: number;
      expiring_credentials_24h: number;
      active_webhook_endpoints: number;
      idempotency_keys_active: number;
      idempotency_keys_expired: number;
      rate_limit_hits_last_hour: number;
    }[]
  >`
    select
      (select count(*)::int from "integration_clients" where "status" = 'ACTIVE') as active_clients,
      (
        select count(*)::int
        from "integration_credentials"
        where "revoked_at" is null
          and ("expires_at" is null or "expires_at" > now())
      ) as active_credentials,
      (
        select count(*)::int
        from "integration_credentials"
        where "revoked_at" is null
          and "expires_at" is not null
          and "expires_at" > now()
          and "expires_at" <= now() + interval '24 hours'
      ) as expiring_credentials_24h,
      (select count(*)::int from "webhook_endpoints" where "is_active" = true) as active_webhook_endpoints,
      (select count(*)::int from "idempotency_keys" where "expires_at" > now()) as idempotency_keys_active,
      (select count(*)::int from "idempotency_keys" where "expires_at" <= now()) as idempotency_keys_expired,
      (
        select coalesce(sum("count"), 0)::int
        from "rate_limit_counters"
        where "window_start" >= now() - interval '1 hour'
      ) as rate_limit_hits_last_hour
  `;

  const queryLatencyMs = Date.now() - startedAt;

  const outbox = {
    pendingCount: outboxRow?.pending_count ?? 0,
    dueNowCount: outboxRow?.due_now_count ?? 0,
    deadLetterCount: outboxRow?.dead_letter_count ?? 0,
    oldestPendingAgeSeconds: outboxRow?.oldest_pending_age_seconds ?? null,
  };

  const reservations = {
    openCount: reservationRow?.open_count ?? 0,
    overdueCount: reservationRow?.overdue_count ?? 0,
  };

  const inventory = {
    totalPools: inventoryRow?.total_pools ?? 0,
    centralPools: inventoryRow?.central_pools ?? 0,
    warehousePools: inventoryRow?.warehouse_pools ?? 0,
    activeWarehouses: inventoryRow?.active_warehouses ?? 0,
    activeStores: inventoryRow?.active_stores ?? 0,
  };

  const integrations = {
    activeClients: integrationRow?.active_clients ?? 0,
    activeCredentials: integrationRow?.active_credentials ?? 0,
    expiringCredentials24h: integrationRow?.expiring_credentials_24h ?? 0,
    activeWebhookEndpoints: integrationRow?.active_webhook_endpoints ?? 0,
    idempotencyKeysActive: integrationRow?.idempotency_keys_active ?? 0,
    idempotencyKeysExpired: integrationRow?.idempotency_keys_expired ?? 0,
    rateLimitHitsLastHour: integrationRow?.rate_limit_hits_last_hour ?? 0,
  };

  const { status, alerts } = evaluateOpsAlerts(
    { outbox, reservations, integrations },
    thresholds,
  );

  return {
    status,
    collectedAt: new Date().toISOString(),
    database: {
      reachable: true,
      queryLatencyMs,
    },
    outbox,
    reservations,
    inventory,
    integrations,
    alerts,
  };
}
