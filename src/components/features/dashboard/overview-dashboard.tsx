"use client";

import * as React from "react";
import Link from "next/link";
import {
  IconActivity,
  IconAlertTriangle,
  IconArrowsLeftRight,
  IconBoxSeam,
  IconBuildingStore,
  IconClipboardCheck,
  IconPlus,
  IconReceiptRefund,
  IconRefresh,
} from "@tabler/icons-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { useSession } from "@/components/providers/session-provider";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime, formatQuantityDisplay } from "@/lib/format";
import type { OpsMetricsDtoShape } from "@/modules/ops/schemas";

interface MovementSummary {
  id: string;
  variantId: string;
  warehouseId: string | null;
  movementType: string;
  quantityDelta: string;
  quantityAfter: string;
  reasonCode: string | null;
  createdAt: string;
}

interface ReturnSummary {
  id: string;
  storeId: string;
  variantId: string;
  quantity: string;
  disposition: string;
  reasonCode: string;
  createdAt: string;
}

const poolChartConfig = {
  value: {
    label: "Count",
    color: "var(--chart-2)",
  },
} satisfies ChartConfig;

export function OverviewDashboard() {
  const { user, stores, isGlobalAdmin, activeStore } = useSession();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);
  const [metrics, setMetrics] = React.useState<OpsMetricsDtoShape | null>(null);
  const [movements, setMovements] = React.useState<MovementSummary[]>([]);
  const [returns, setReturns] = React.useState<ReturnSummary[]>([]);

  const loadDashboard = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (isGlobalAdmin) {
        const [metricsRes, movementsRes] = await Promise.all([
          apiFetch<OpsMetricsDtoShape>("/api/v1/ops/metrics"),
          apiFetch<{ data: MovementSummary[] }>(
            "/api/v1/inventory/movements?limit=8",
          ),
        ]);
        setMetrics(metricsRes);
        setMovements(movementsRes.data);
      } else {
        const returnsRes = await apiFetch<{ data: ReturnSummary[] }>(
          "/api/v1/returns?limit=8",
        );
        setReturns(returnsRes.data);
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [isGlobalAdmin]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void loadDashboard();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadDashboard]);

  const chartData = React.useMemo(() => {
    if (!metrics) return [];
    return [
      { category: "Central Pools", value: metrics.inventory.centralPools },
      { category: "Warehouse Pools", value: metrics.inventory.warehousePools },
      { category: "Open Resv.", value: metrics.reservations.openCount },
      { category: "Outbox Pending", value: metrics.outbox.pendingCount },
      { category: "Dead Letters", value: metrics.outbox.deadLetterCount },
    ];
  }, [metrics]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`Welcome back, ${user.name}`}
        description={
          isGlobalAdmin
            ? "Platform-wide inventory health, stock pool distribution, and recent ledger activity."
            : "Assigned store operations, stock availability, reservations, and returns."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadDashboard()}
              disabled={loading}
            >
              <IconRefresh data-icon="inline-start" />
              Refresh
            </Button>
            {isGlobalAdmin ? (
              <Button
                size="sm"
                nativeButton={false}
                render={<Link href="/inventory/movements" />}
              >
                <IconPlus data-icon="inline-start" />
                Post movement
              </Button>
            ) : (
              <Button
                size="sm"
                nativeButton={false}
                render={<Link href="/reservations" />}
              >
                <IconPlus data-icon="inline-start" />
                Reservations
              </Button>
            )}
          </div>
        }
      />

      <ProblemAlert error={error} />

      {isGlobalAdmin && metrics && metrics.alerts.length > 0 ? (
        <Alert variant="destructive">
          <IconAlertTriangle />
          <AlertTitle>
            {metrics.alerts.length} active operational{" "}
            {metrics.alerts.length === 1 ? "alert" : "alerts"}
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {metrics.alerts[0]?.message}
              {metrics.alerts.length > 1
                ? ` (+${metrics.alerts.length - 1} more)`
                : ""}
            </span>
            <Button
              size="xs"
              variant="outline"
              nativeButton={false}
              render={<Link href="/ops" />}
            >
              Inspect alerts
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {loading ? (
        <DataTableSkeleton rows={4} columns={4} />
      ) : isGlobalAdmin && metrics ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card size="sm">
              <CardHeader>
                <CardDescription>System Health</CardDescription>
                <CardTitle className="flex items-center gap-2">
                  <StatusBadge status={metrics.status} />
                  <span className="font-mono text-sm tabular-nums text-muted-foreground">
                    {metrics.database.queryLatencyMs} ms DB
                  </span>
                </CardTitle>
                <CardAction>
                  <IconActivity className="size-4 text-muted-foreground" />
                </CardAction>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {metrics.inventory.activeStores} active stores ·{" "}
                {metrics.inventory.activeWarehouses} active warehouses
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardDescription>Stock Pools</CardDescription>
                <CardTitle className="font-mono text-2xl tabular-nums">
                  {metrics.inventory.totalPools}
                </CardTitle>
                <CardAction>
                  <IconBoxSeam className="size-4 text-muted-foreground" />
                </CardAction>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {metrics.inventory.centralPools} central ·{" "}
                {metrics.inventory.warehousePools} warehouse
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardDescription>Reservations</CardDescription>
                <CardTitle className="font-mono text-2xl tabular-nums">
                  {metrics.reservations.openCount}
                </CardTitle>
                <CardAction>
                  <IconClipboardCheck className="size-4 text-muted-foreground" />
                </CardAction>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {metrics.reservations.overdueCount} overdue awaiting expiry
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardDescription>Outbox & Webhooks</CardDescription>
                <CardTitle className="font-mono text-2xl tabular-nums">
                  {metrics.outbox.pendingCount}
                </CardTitle>
                <CardAction>
                  <IconArrowsLeftRight className="size-4 text-muted-foreground" />
                </CardAction>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {metrics.outbox.deadLetterCount} dead-lettered ·{" "}
                {metrics.integrations.expiringCredentials24h} keys expiring 24h
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-5">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Platform Snapshot</CardTitle>
                <CardDescription>
                  Pools, open reservations, and outbox queue
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ChartContainer config={poolChartConfig} className="h-64 w-full">
                  <BarChart
                    data={chartData}
                    margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid vertical={false} />
                    <XAxis
                      dataKey="category"
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                    />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Bar
                      dataKey="value"
                      fill="var(--color-value)"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ChartContainer>
              </CardContent>
            </Card>

            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>Recent Stock Movements</CardTitle>
                <CardDescription>
                  Latest append-only inventory ledger entries
                </CardDescription>
                <CardAction>
                  <Button
                    variant="outline"
                    size="xs"
                    nativeButton={false}
                    render={<Link href="/inventory/movements" />}
                  >
                    View all
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent>
                {movements.length === 0 ? (
                  <Empty>
                    <EmptyHeader>
                      <EmptyTitle>No movements recorded yet</EmptyTitle>
                      <EmptyDescription>
                        Post opening stock or adjustments to populate the ledger.
                      </EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent>
                      <Button
                        size="sm"
                        nativeButton={false}
                        render={<Link href="/inventory/movements" />}
                      >
                        Post movement
                      </Button>
                    </EmptyContent>
                  </Empty>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Type</TableHead>
                        <TableHead className="text-right">Delta</TableHead>
                        <TableHead className="text-right">After</TableHead>
                        <TableHead>Reason</TableHead>
                        <TableHead>Recorded</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {movements.map((m) => (
                        <TableRow key={m.id}>
                          <TableCell>
                            <StatusBadge status={m.movementType} />
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {formatQuantityDisplay(m.quantityDelta)}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {formatQuantityDisplay(m.quantityAfter)}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {m.reasonCode ?? "—"}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {formatDateTime(m.createdAt)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card size="sm">
              <CardHeader>
                <CardTitle>Catalog Products</CardTitle>
                <CardDescription>Manage SKUs & unit conversions</CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  render={<Link href="/catalog/products" />}
                >
                  Open catalog
                </Button>
              </CardContent>
            </Card>
            <Card size="sm">
              <CardHeader>
                <CardTitle>Reconciliation</CardTitle>
                <CardDescription>Verify ledger vs projections</CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  render={<Link href="/inventory/reconciliation" />}
                >
                  Run scan
                </Button>
              </CardContent>
            </Card>
            <Card size="sm">
              <CardHeader>
                <CardTitle>ERP Integrations</CardTitle>
                <CardDescription>Keys, mappings & imports</CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  render={<Link href="/integrations" />}
                >
                  Manage clients
                </Button>
              </CardContent>
            </Card>
            <Card size="sm">
              <CardHeader>
                <CardTitle>Audit Logs</CardTitle>
                <CardDescription>Inspect administrative changes</CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  render={<Link href="/ops/audit-logs" />}
                >
                  Browse logs
                </Button>
              </CardContent>
            </Card>
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {stores.length === 0 ? (
              <Card className="md:col-span-2 lg:col-span-3">
                <CardContent className="py-8">
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <IconBuildingStore />
                      </EmptyMedia>
                      <EmptyTitle>No stores assigned</EmptyTitle>
                      <EmptyDescription>
                        Ask an administrator to grant your account access to a
                        store.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </CardContent>
              </Card>
            ) : (
              stores.map((store) => (
                <Card key={store.storeId} size="sm">
                  <CardHeader>
                    <CardTitle className="flex items-center justify-between gap-2">
                      <span className="truncate">{store.storeName}</span>
                      <StatusBadge status={store.role} />
                    </CardTitle>
                    <CardDescription className="font-mono text-xs">
                      {store.storeSlug}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-wrap gap-2">
                    <Button
                      size="xs"
                      variant="outline"
                      nativeButton={false}
                      render={<Link href={`/stores/${store.storeId}`} />}
                    >
                      Products & Pricing
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      nativeButton={false}
                      render={<Link href="/reservations" />}
                    >
                      Reservations
                    </Button>
                  </CardContent>
                </Card>
              ))
            )}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <IconReceiptRefund className="size-4 text-muted-foreground" />
                Recent Returns
              </CardTitle>
              <CardDescription>
                Latest returns across your accessible stores
                {activeStore ? ` (active: ${activeStore.storeName})` : ""}
              </CardDescription>
              <CardAction>
                <Button
                  size="xs"
                  variant="outline"
                  nativeButton={false}
                  render={<Link href="/returns" />}
                >
                  Open returns
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              {returns.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>No returns recorded</EmptyTitle>
                    <EmptyDescription>
                      Recorded restocks and write-offs will appear here.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Disposition</TableHead>
                      <TableHead className="text-right">Quantity</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead>Recorded</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {returns.map((ret) => (
                      <TableRow key={ret.id}>
                        <TableCell>
                          <StatusBadge status={ret.disposition} />
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {formatQuantityDisplay(ret.quantity)}
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {ret.reasonCode}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {formatDateTime(ret.createdAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
