"use client";

import * as React from "react";
import {
  IconCheck,
  IconClipboardCheck,
  IconPlayerPlay,
  IconShieldLock,
} from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { formatDateTime, formatQuantityDisplay } from "@/lib/format";

interface DriftItem {
  kind:
    | "POOL_ON_HAND"
    | "WAREHOUSE_ON_HAND"
    | "RESERVED"
    | "RESERVED_EXCEEDS_ON_HAND";
  variantId: string;
  warehouseId: string | null;
  expected: string;
  actual: string;
}

interface ReconciliationPage {
  checkedPools: number;
  drift: DriftItem[];
  nextCursor: string | null;
  asOf: string;
}

export function ReconciliationView() {
  const { isGlobalAdmin } = useSession();
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [checkedTotal, setCheckedTotal] = React.useState(0);
  const [driftItems, setDriftItems] = React.useState<DriftItem[]>([]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [asOf, setAsOf] = React.useState<string | null>(null);
  const [hasRun, setHasRun] = React.useState(false);

  if (!isGlobalAdmin) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <IconShieldLock />
          </EmptyMedia>
          <EmptyTitle>Administrator access required</EmptyTitle>
          <EmptyDescription>
            Ledger reconciliation is restricted to OWNER and ADMIN roles.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  async function scanNextBatch(reset = false) {
    setRunning(true);
    setError(null);
    try {
      const res = await apiFetch<ReconciliationPage>(
        `/api/v1/inventory/reconciliation${buildQueryString({
          limit: 200,
          cursor: reset ? undefined : nextCursor ?? undefined,
        })}`,
      );
      setHasRun(true);
      setAsOf(res.asOf);
      setNextCursor(res.nextCursor);
      setCheckedTotal((prev) =>
        reset ? res.checkedPools : prev + res.checkedPools,
      );
      setDriftItems((prev) => (reset ? res.drift : [...prev, ...res.drift]));
    } catch (err) {
      setError(err);
    } finally {
      setRunning(false);
    }
  }

  async function runFullScan() {
    setRunning(true);
    setError(null);
    let cursor: string | undefined;
    let totalChecked = 0;
    const accumulatedDrift: DriftItem[] = [];
    let latestAsOf: string | null = null;

    try {
      do {
        const res = await apiFetch<ReconciliationPage>(
          `/api/v1/inventory/reconciliation${buildQueryString({
            limit: 500,
            cursor,
          })}`,
        );
        totalChecked += res.checkedPools;
        accumulatedDrift.push(...res.drift);
        latestAsOf = res.asOf;
        cursor = res.nextCursor ?? undefined;
      } while (cursor);

      setHasRun(true);
      setCheckedTotal(totalChecked);
      setDriftItems(accumulatedDrift);
      setNextCursor(null);
      setAsOf(latestAsOf);
    } catch (err) {
      setError(err);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Ledger Reconciliation"
        description="Read-only verification comparing append-only stock_movements and reservation_events against stock_pools and warehouse_stock projections."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Stock Balances", href: "/inventory" },
          { label: "Reconciliation" },
        ]}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={running}
              onClick={() => void scanNextBatch(true)}
            >
              Scan first 200
            </Button>
            {nextCursor ? (
              <Button
                size="sm"
                variant="outline"
                disabled={running}
                onClick={() => void scanNextBatch(false)}
              >
                Scan next 200
              </Button>
            ) : null}
            <Button
              size="sm"
              disabled={running}
              onClick={() => void runFullScan()}
            >
              {running ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <IconPlayerPlay data-icon="inline-start" />
              )}
              Run full scan
            </Button>
          </div>
        }
      />

      <ProblemAlert error={error} />

      {!hasRun ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconClipboardCheck />
            </EmptyMedia>
            <EmptyTitle>Ready to verify ledger integrity</EmptyTitle>
            <EmptyDescription>
              Run a read-only reconciliation scan to check for any projection
              drift. Drift is reported, never auto-mutated.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" onClick={() => void runFullScan()} disabled={running}>
              <IconPlayerPlay data-icon="inline-start" />
              Run full scan
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card size="sm">
              <CardHeader>
                <CardTitle className="font-mono text-2xl tabular-nums">
                  {checkedTotal}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Pools checked {nextCursor ? "(more pages remaining)" : "(scan complete)"}
              </CardContent>
            </Card>
            <Card size="sm">
              <CardHeader>
                <CardTitle className="font-mono text-2xl tabular-nums">
                  {driftItems.length}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Drift discrepancies detected
              </CardContent>
            </Card>
            <Card size="sm">
              <CardHeader>
                <CardTitle className="text-sm font-medium">
                  {formatDateTime(asOf)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Snapshot timestamp
              </CardContent>
            </Card>
          </div>

          {driftItems.length === 0 ? (
            <Alert>
              <IconCheck />
              <AlertTitle>Zero drift detected</AlertTitle>
              <AlertDescription>
                Every checked stock pool and warehouse projection matches the
                append-only ledger exactly.
              </AlertDescription>
            </Alert>
          ) : (
            <div className="rounded-lg border bg-card p-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Drift Kind</TableHead>
                    <TableHead>Variant ID</TableHead>
                    <TableHead>Warehouse ID</TableHead>
                    <TableHead className="text-right">Expected (Ledger)</TableHead>
                    <TableHead className="text-right">Actual (Projection)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {driftItems.map((d, idx) => (
                    <TableRow key={`${d.variantId}-${d.kind}-${idx}`}>
                      <TableCell>
                        <StatusBadge status="FAILED" label={d.kind} />
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {d.variantId}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {d.warehouseId ?? "CENTRAL"}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatQuantityDisplay(d.expected)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatQuantityDisplay(d.actual)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
