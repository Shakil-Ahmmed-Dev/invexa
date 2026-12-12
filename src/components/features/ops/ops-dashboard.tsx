"use client";

import * as React from "react";
import Link from "next/link";
import { IconRefresh, IconShieldLock } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { OpsMetricsDtoShape } from "@/modules/ops/schemas";

interface HealthDto {
  status: string;
  database: string;
  timestamp: string;
}

export function OpsDashboard() {
  const { isGlobalAdmin } = useSession();
  const [metrics, setMetrics] = React.useState<OpsMetricsDtoShape | null>(null);
  const [health, setHealth] = React.useState<HealthDto | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [autoRefresh, setAutoRefresh] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);

  const load = React.useCallback(async () => {
    if (!isGlobalAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [m, h] = await Promise.all([
        apiFetch<OpsMetricsDtoShape>("/api/v1/ops/metrics"),
        apiFetch<HealthDto>("/api/v1/health"),
      ]);
      setMetrics(m);
      setHealth(h);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [isGlobalAdmin]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  React.useEffect(() => {
    if (!autoRefresh || !isGlobalAdmin) return;
    const id = window.setInterval(() => {
      void load();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, isGlobalAdmin, load]);

  if (!isGlobalAdmin) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <IconShieldLock />
          </EmptyMedia>
          <EmptyTitle>Administrator access required</EmptyTitle>
          <EmptyDescription>
            Operational metrics are restricted to OWNER and ADMIN roles.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Operational Metrics"
        description="Live Postgres telemetry, outbox backlog, reservation expiry lag, and threshold alerts."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Ops Metrics" },
        ]}
        actions={
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <Switch
                id="ops-auto-refresh"
                checked={autoRefresh}
                onCheckedChange={setAutoRefresh}
              />
              <Label htmlFor="ops-auto-refresh" className="text-xs">
                Auto-refresh (30s)
              </Label>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => void load()}
            >
              <IconRefresh data-icon="inline-start" />
              Refresh
            </Button>
          </div>
        }
      />

      <ProblemAlert error={error} />

      {loading && !metrics ? (
        <DataTableSkeleton rows={5} columns={4} />
      ) : metrics ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Card size="sm">
              <CardHeader>
                <CardDescription>Overall Status & Database</CardDescription>
                <CardTitle className="flex items-center gap-2">
                  <StatusBadge status={metrics.status} />
                  <span className="font-mono text-sm tabular-nums">
                    {metrics.database.queryLatencyMs} ms
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1 text-xs text-muted-foreground">
                <span>
                  Probe: {health?.database ?? (metrics.database.reachable ? "ok" : "error")}
                </span>
                <span>Collected: {formatDateTime(metrics.collectedAt)}</span>
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardDescription>Outbox Delivery Queue</CardDescription>
                <CardTitle className="font-mono text-xl tabular-nums">
                  {metrics.outbox.pendingCount} pending ·{" "}
                  {metrics.outbox.deadLetterCount} dead-letter
                </CardTitle>
              </CardHeader>
              <CardContent className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  Due now: {metrics.outbox.dueNowCount} · Oldest:{" "}
                  {metrics.outbox.oldestPendingAgeSeconds ?? 0}s
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  nativeButton={false}
                  render={<Link href="/outbox" />}
                >
                  Open outbox
                </Button>
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardDescription>Reservations & Expiry</CardDescription>
                <CardTitle className="font-mono text-xl tabular-nums">
                  {metrics.reservations.openCount} open ·{" "}
                  {metrics.reservations.overdueCount} overdue
                </CardTitle>
              </CardHeader>
              <CardContent className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Overdue items release lazily on read/write</span>
                <Button
                  size="xs"
                  variant="outline"
                  nativeButton={false}
                  render={<Link href="/reservations" />}
                >
                  View
                </Button>
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardDescription>Inventory Footprint</CardDescription>
                <CardTitle className="font-mono text-xl tabular-nums">
                  {metrics.inventory.totalPools} stock pools
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {metrics.inventory.centralPools} CENTRAL ·{" "}
                {metrics.inventory.warehousePools} WAREHOUSE ·{" "}
                {metrics.inventory.activeStores} stores ·{" "}
                {metrics.inventory.activeWarehouses} warehouses
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardDescription>Integrations & Credentials</CardDescription>
                <CardTitle className="font-mono text-xl tabular-nums">
                  {metrics.integrations.activeClients} clients ·{" "}
                  {metrics.integrations.activeCredentials} keys
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Expiring in 24h: {metrics.integrations.expiringCredentials24h} ·
                Active webhooks: {metrics.integrations.activeWebhookEndpoints}
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardDescription>Idempotency & Rate Limits</CardDescription>
                <CardTitle className="font-mono text-xl tabular-nums">
                  {metrics.integrations.rateLimitHitsLastHour} hits/hr
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Idempotency keys: {metrics.integrations.idempotencyKeysActive}{" "}
                active · {metrics.integrations.idempotencyKeysExpired} expired
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Threshold Alerts</CardTitle>
              <CardDescription>
                Automatically evaluated against platform operational limits.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {metrics.alerts.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>All thresholds healthy</EmptyTitle>
                    <EmptyDescription>
                      No warning or critical alerts are currently triggered.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Severity</TableHead>
                      <TableHead>Code</TableHead>
                      <TableHead>Message</TableHead>
                      <TableHead className="text-right">Observed</TableHead>
                      <TableHead className="text-right">Threshold</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {metrics.alerts.map((alert) => (
                      <TableRow key={alert.code}>
                        <TableCell>
                          <StatusBadge status={alert.severity} />
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {alert.code}
                        </TableCell>
                        <TableCell>{alert.message}</TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {alert.value}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {alert.threshold}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
