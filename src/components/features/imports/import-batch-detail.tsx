"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  IconCheck,
  IconPlayerPlay,
  IconRefresh,
  IconShieldLock,
  IconX,
} from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { JsonViewer } from "@/components/shared/json-viewer";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { VariantPicker } from "@/components/shared/variant-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime, formatMoneyDisplay, formatQuantityDisplay } from "@/lib/format";
import type {
  ImportBatchDetailDtoShape,
  ImportBatchItemDtoShape,
  ImportReconciliationReportDtoShape,
} from "@/modules/imports/schemas";

interface ItemOverrideDraft {
  variantId?: string;
  openingStockOverride?: string;
}

export function ImportBatchDetailView({
  clientId,
  batchId,
}: {
  clientId: string;
  batchId: string;
}) {
  const router = useRouter();
  const { isGlobalAdmin } = useSession();
  const [batch, setBatch] = React.useState<ImportBatchDetailDtoShape | null>(
    null,
  );
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [overrides, setOverrides] = React.useState<
    Record<string, ItemOverrideDraft>
  >({});
  const [executing, setExecuting] = React.useState(false);
  const [execOpen, setExecOpen] = React.useState(false);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [payloadItem, setPayloadItem] =
    React.useState<ImportBatchItemDtoShape | null>(null);

  const [recon, setRecon] =
    React.useState<ImportReconciliationReportDtoShape | null>(null);
  const [reconLoading, setReconLoading] = React.useState(false);
  const [reconError, setReconError] = React.useState<unknown>(null);

  const load = React.useCallback(async () => {
    if (!isGlobalAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<ImportBatchDetailDtoShape>(
        `/api/v1/integrations/clients/${clientId}/imports/${batchId}`,
      );
      setBatch(data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [clientId, batchId, isGlobalAdmin]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  const loadReconciliation = React.useCallback(async () => {
    setReconLoading(true);
    setReconError(null);
    try {
      const rep = await apiFetch<ImportReconciliationReportDtoShape>(
        `/api/v1/integrations/clients/${clientId}/imports/${batchId}/reconciliation`,
      );
      setRecon(rep);
    } catch (err) {
      setReconError(err);
    } finally {
      setReconLoading(false);
    }
  }, [clientId, batchId]);

  if (!isGlobalAdmin) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <IconShieldLock />
          </EmptyMedia>
          <EmptyTitle>Administrator access required</EmptyTitle>
          <EmptyDescription>
            Migration batches are restricted to OWNER and ADMIN roles.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (loading) return <DataTableSkeleton rows={6} columns={5} />;

  if (!batch) {
    return (
      <div className="flex flex-col gap-4">
        <ProblemAlert error={error} />
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href={`/integrations/${clientId}`} />}
        >
          Back to client
        </Button>
      </div>
    );
  }

  const canExecute = batch.dryRun && batch.status === "COMPLETED";
  const canCancel =
    batch.status === "FAILED" || (batch.dryRun && batch.status !== "CANCELLED");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`Import Batch · ${batch.sourceFilename ?? batch.id.slice(0, 12)}`}
        description={`Created ${formatDateTime(batch.createdAt)}${batch.notes ? ` · ${batch.notes}` : ""}`}
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "ERP Clients", href: "/integrations" },
          { label: "Client", href: `/integrations/${clientId}` },
          { label: batch.id.slice(0, 8) },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={batch.dryRun ? "outline" : "default"}>
              {batch.dryRun ? "DRY RUN" : "LIVE"}
            </Badge>
            <StatusBadge status={batch.status} />
            {canExecute ? (
              <Button
                size="sm"
                disabled={executing}
                onClick={() => setExecOpen(true)}
              >
                <IconPlayerPlay data-icon="inline-start" />
                Execute live import
              </Button>
            ) : null}
            {canCancel ? (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setCancelOpen(true)}
              >
                <IconX data-icon="inline-start" />
                Cancel batch
              </Button>
            ) : null}
          </div>
        }
      />

      <ProblemAlert error={error} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card size="sm">
          <CardHeader>
            <CardDescription>Items</CardDescription>
            <CardTitle className="font-mono text-xl tabular-nums">
              {batch.summary.totalItems} total · {batch.summary.mappedItems} mapped
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {batch.summary.skippedItems} skipped · {batch.summary.failedItems}{" "}
            failed
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Validation</CardDescription>
            <CardTitle className="font-mono text-xl tabular-nums">
              {batch.summary.errorCount} errors · {batch.summary.warningCount}{" "}
              warnings
            </CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Catalog & Prices</CardDescription>
            <CardTitle className="font-mono text-xl tabular-nums">
              {batch.summary.mappingsUpserted} mappings ·{" "}
              {batch.summary.storeProductsSynced} prices
            </CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Opening Stock Posted</CardDescription>
            <CardTitle className="font-mono text-xl tabular-nums">
              {batch.summary.openingMovementsPosted} movements
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Tabs
        defaultValue="items"
        onValueChange={(val) => {
          if (val === "reconciliation" && !recon && !reconLoading) {
            void loadReconciliation();
          }
        }}
      >
        <TabsList>
          <TabsTrigger value="items">Items ({batch.items.length})</TabsTrigger>
          <TabsTrigger value="issues">
            Validation Issues ({batch.validationResults.length})
          </TabsTrigger>
          <TabsTrigger value="reconciliation">
            Migration Reconciliation
          </TabsTrigger>
        </TabsList>

        <TabsContent value="items" className="pt-4">
          <div className="rounded-lg border bg-card p-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>External ID</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Mapped Variant</TableHead>
                  {canExecute ? <TableHead>Override Variant</TableHead> : null}
                  {canExecute ? (
                    <TableHead>Opening Stock Override</TableHead>
                  ) : null}
                  <TableHead>Error</TableHead>
                  <TableHead className="text-right">Payload</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {batch.items.map((item) => {
                  const ov = overrides[item.externalProductId] ?? {};
                  return (
                    <TableRow key={item.id}>
                      <TableCell className="font-mono text-xs font-semibold">
                        {item.externalProductId}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={item.status} />
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {item.mappedVariantId ?? "Unmapped"}
                      </TableCell>
                      {canExecute ? (
                        <TableCell className="w-60">
                          <VariantPicker
                            value={ov.variantId ?? item.mappedVariantId}
                            onSelect={(v) =>
                              setOverrides((prev) => ({
                                ...prev,
                                [item.externalProductId]: {
                                  ...prev[item.externalProductId],
                                  variantId: v?.id,
                                },
                              }))
                            }
                            allowClear
                            placeholder="Override variant..."
                          />
                        </TableCell>
                      ) : null}
                      {canExecute ? (
                        <TableCell className="w-36">
                          <Input
                            placeholder="e.g. 0.000"
                            value={ov.openingStockOverride ?? ""}
                            onChange={(e) =>
                              setOverrides((prev) => ({
                                ...prev,
                                [item.externalProductId]: {
                                  ...prev[item.externalProductId],
                                  openingStockOverride: e.target.value,
                                },
                              }))
                            }
                            className="font-mono text-xs tabular-nums"
                          />
                        </TableCell>
                      ) : null}
                      <TableCell className="max-w-xs truncate text-xs text-destructive">
                        {item.error ?? "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => setPayloadItem(item)}
                        >
                          JSON
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        <TabsContent value="issues" className="pt-4">
          {batch.validationResults.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>No validation issues</EmptyTitle>
                <EmptyDescription>
                  All items passed adapter validation cleanly.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="rounded-lg border bg-card p-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Severity</TableHead>
                    <TableHead>Code</TableHead>
                    <TableHead>Message</TableHead>
                    <TableHead>Recorded</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {batch.validationResults.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell>
                        <StatusBadge status={v.severity} />
                      </TableCell>
                      <TableCell className="font-mono text-xs">{v.code}</TableCell>
                      <TableCell className="text-sm">{v.message}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDateTime(v.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="reconciliation" className="pt-4">
          <div className="flex flex-col gap-4">
            <div className="flex justify-end">
              <Button
                size="sm"
                variant="outline"
                disabled={reconLoading}
                onClick={() => void loadReconciliation()}
              >
                {reconLoading ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <IconRefresh data-icon="inline-start" />
                )}
                Refresh report
              </Button>
            </div>

            <ProblemAlert error={reconError} />

            {reconLoading && !recon ? (
              <DataTableSkeleton rows={5} columns={5} />
            ) : recon ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Card size="sm">
                    <CardHeader>
                      <CardDescription>Price Parity</CardDescription>
                      <CardTitle className="font-mono text-lg tabular-nums">
                        {recon.summary.priceMatchedCount} matched ·{" "}
                        {recon.summary.priceMismatchCount} mismatched
                      </CardTitle>
                    </CardHeader>
                  </Card>
                  <Card size="sm">
                    <CardHeader>
                      <CardDescription>Stock Parity</CardDescription>
                      <CardTitle className="font-mono text-lg tabular-nums">
                        {recon.summary.stockMatchedCount} matched ·{" "}
                        {recon.summary.stockMismatchCount} mismatched
                      </CardTitle>
                    </CardHeader>
                  </Card>
                  <Card size="sm">
                    <CardHeader>
                      <CardDescription>Legacy vs Invexa Total</CardDescription>
                      <CardTitle className="font-mono text-sm tabular-nums">
                        {formatQuantityDisplay(recon.summary.totalLegacyOpeningStock)}{" "}
                        → {formatQuantityDisplay(recon.summary.totalInvexaOnHand)}
                      </CardTitle>
                    </CardHeader>
                  </Card>
                  <Card size="sm">
                    <CardHeader>
                      <CardDescription>Ledger Drift</CardDescription>
                      <CardTitle className="font-mono text-lg tabular-nums">
                        {recon.summary.ledgerDriftCount}
                      </CardTitle>
                    </CardHeader>
                  </Card>
                </div>

                <div className="rounded-lg border bg-card p-4">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>External ID / Product</TableHead>
                        <TableHead>Mapping</TableHead>
                        <TableHead className="text-right">
                          Price (Legacy / Invexa)
                        </TableHead>
                        <TableHead className="text-right">
                          Stock (Expected / Posted / OnHand)
                        </TableHead>
                        <TableHead>Match</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {recon.items.map((item) => (
                        <TableRow key={item.itemId}>
                          <TableCell>
                            <div className="flex flex-col">
                              <span className="font-mono text-xs font-semibold">
                                {item.externalProductId}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {item.productName ?? "—"}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={item.mappingStatus} />
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {formatMoneyDisplay(item.legacyPrice, recon.currency)}{" "}
                            /{" "}
                            {formatMoneyDisplay(item.invexaPrice, recon.currency)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {formatQuantityDisplay(item.expectedOpeningStock)} /{" "}
                            {formatQuantityDisplay(item.batchOpeningPosted)} /{" "}
                            {formatQuantityDisplay(item.invexaOnHand)}
                          </TableCell>
                          <TableCell>
                            {item.priceMatch === true && item.stockMatch === true ? (
                              <Badge variant="outline" className="gap-1">
                                <IconCheck className="size-3" /> Parity OK
                              </Badge>
                            ) : (
                              <StatusBadge status="WARNING" label="Review" />
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </>
            ) : null}
          </div>
        </TabsContent>
      </Tabs>

      <Sheet
        open={Boolean(payloadItem)}
        onOpenChange={(o) => !o && setPayloadItem(null)}
      >
        <SheetContent className="overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle className="font-mono">
              {payloadItem?.externalProductId ?? "Item payload"}
            </SheetTitle>
            <SheetDescription>Raw legacy ERP payload</SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-6">
            {payloadItem ? <JsonViewer data={payloadItem.rawPayload} /> : null}
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={execOpen}
        onOpenChange={setExecOpen}
        title="Execute live import"
        description="This creates a live import batch applying any inline overrides, upserting mappings, syncing store prices, and posting OPENING stock movements."
        confirmLabel="Execute live import"
        onConfirm={async () => {
          setExecuting(true);
          try {
            const itemOverrides = Object.entries(overrides)
              .filter(
                ([, val]) =>
                  Boolean(val.variantId) ||
                  Boolean(val.openingStockOverride?.trim()),
              )
              .map(([externalProductId, val]) => ({
                externalProductId,
                ...(val.variantId ? { variantId: val.variantId } : {}),
                ...(val.openingStockOverride?.trim()
                  ? { openingStockOverride: val.openingStockOverride.trim() }
                  : {}),
              }));

            const liveBatch = await apiFetch<ImportBatchDetailDtoShape>(
              `/api/v1/integrations/clients/${clientId}/imports/${batchId}/execute`,
              {
                method: "POST",
                body: JSON.stringify({
                  itemOverrides:
                    itemOverrides.length > 0 ? itemOverrides : undefined,
                }),
              },
            );
            toast.add({
              type: "success",
              title: "Live import executed",
            });
            router.push(`/integrations/${clientId}/imports/${liveBatch.id}`);
          } finally {
            setExecuting(false);
          }
        }}
      />

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel import batch"
        description="Mark this dry-run or failed batch as CANCELLED?"
        confirmLabel="Cancel batch"
        destructive
        onConfirm={async () => {
          await apiFetch(
            `/api/v1/integrations/clients/${clientId}/imports/${batchId}/cancel`,
            { method: "POST" },
          );
          toast.add({ type: "success", title: "Batch cancelled" });
          await load();
        }}
      />
    </div>
  );
}
