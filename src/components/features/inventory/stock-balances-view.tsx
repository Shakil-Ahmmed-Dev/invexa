"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  IconAlertTriangle,
  IconArrowsLeftRight,
  IconBoxSeam,
  IconHistory,
  IconSearch,
} from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { CursorPagination } from "@/components/shared/cursor-pagination";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { formatDateTime, formatQuantityDisplay } from "@/lib/format";

interface StockBalanceRow {
  variantId: string;
  productId: string;
  productName: string;
  productSlug: string;
  sku: string;
  barcode: string | null;
  baseUnitCode: string;
  variantStatus: "DRAFT" | "ACTIVE" | "ARCHIVED";
  trackingMode: "CENTRAL" | "WAREHOUSE";
  onHand: string;
  reserved: string;
  available: string;
  warehouseCount: number;
  updatedAt: string | null;
}

interface VariantStockDetail {
  variantId: string;
  trackingMode: "CENTRAL" | "WAREHOUSE";
  onHand: string;
  reserved: string;
  available: string;
  warehouses: Array<{
    warehouseId: string;
    code: string;
    name: string;
    status: "ACTIVE" | "ARCHIVED";
    onHand: string;
    updatedAt: string;
  }>;
  updatedAt: string | null;
}

interface WarehouseLookup {
  id: string;
  name: string;
  code: string;
  status: "ACTIVE" | "ARCHIVED";
}

export function StockBalancesView() {
  const { isGlobalAdmin } = useSession();
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";

  const [rows, setRows] = React.useState<StockBalanceRow[]>([]);
  const [warehouses, setWarehouses] = React.useState<WarehouseLookup[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [searchInput, setSearchInput] = React.useState(initialQuery);
  const [queryText, setQueryText] = React.useState(initialQuery);
  const [modeFilter, setModeFilter] = React.useState("ALL");
  const [warehouseFilter, setWarehouseFilter] = React.useState("ALL");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  // Variant detail sheet
  const [selectedRow, setSelectedRow] = React.useState<StockBalanceRow | null>(
    null,
  );
  const [detail, setDetail] = React.useState<VariantStockDetail | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [detailError, setDetailError] = React.useState<unknown>(null);

  // Switch tracking mode dialog
  const [switchOpen, setSwitchOpen] = React.useState(false);
  const [targetWarehouseId, setTargetWarehouseId] = React.useState("");
  const [switchNote, setSwitchNote] = React.useState("");
  const [switching, setSwitching] = React.useState(false);
  const [switchError, setSwitchError] = React.useState<unknown>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  React.useEffect(() => {
    if (!isGlobalAdmin) return;
    apiFetch<{ data: WarehouseLookup[] }>("/api/v1/warehouses?limit=100")
      .then((res) => setWarehouses(res.data))
      .catch(() => {});
  }, [isGlobalAdmin]);

  const loadBalances = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        data: StockBalanceRow[];
        nextCursor: string | null;
      }>(
        `/api/v1/inventory/balances${buildQueryString({
          limit,
          cursor: currentCursor,
          q: queryText || undefined,
          trackingMode: modeFilter === "ALL" ? undefined : modeFilter,
          warehouseId: warehouseFilter === "ALL" ? undefined : warehouseFilter,
        })}`,
      );
      setRows(res.data);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [limit, currentCursor, queryText, modeFilter, warehouseFilter]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void loadBalances();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadBalances]);

  async function openDetail(row: StockBalanceRow) {
    setSelectedRow(row);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const d = await apiFetch<VariantStockDetail>(
        `/api/v1/inventory/variants/${row.variantId}`,
      );
      setDetail(d);
    } catch (err) {
      setDetailError(err);
    } finally {
      setDetailLoading(false);
    }
  }

  function openSwitchMode() {
    const activeWh = warehouses.filter((w) => w.status === "ACTIVE");
    setTargetWarehouseId(activeWh[0]?.id ?? "");
    setSwitchNote("");
    setSwitchError(null);
    setSwitchOpen(true);
  }

  async function handleSwitchMode(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedRow) return;
    setSwitching(true);
    setSwitchError(null);
    try {
      const updated = await apiFetch<VariantStockDetail>(
        `/api/v1/inventory/variants/${selectedRow.variantId}/tracking-mode`,
        {
          method: "PUT",
          body: JSON.stringify({
            trackingMode: "WAREHOUSE",
            warehouseId: targetWarehouseId || undefined,
            note: switchNote.trim() || undefined,
          }),
        },
      );
      setDetail(updated);
      setSwitchOpen(false);
      toast.add({
        type: "success",
        title: "Tracking mode switched to WAREHOUSE",
      });
      await loadBalances();
    } catch (err) {
      setSwitchError(err);
    } finally {
      setSwitching(false);
    }
  }

  const activeWarehouses = warehouses.filter((w) => w.status === "ACTIVE");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Stock Balances"
        description="Authoritative physical on-hand, reserved holds, and available-to-sell quantities across all variants."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Stock Balances" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link href="/inventory/movements" />}
            >
              <IconHistory data-icon="inline-start" />
              Movements
            </Button>
            {isGlobalAdmin ? (
              <Button
                size="sm"
                variant="outline"
                nativeButton={false}
                render={<Link href="/inventory/transfers" />}
              >
                <IconArrowsLeftRight data-icon="inline-start" />
                Transfers
              </Button>
            ) : null}
          </div>
        }
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setQueryText(searchInput.trim());
          setCursorStack([null]);
        }}
        className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <Input
          placeholder="Search SKU, barcode, or product..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <Select
          value={modeFilter}
          onValueChange={(v) => {
            if (v) {
              setModeFilter(v);
              setCursorStack([null]);
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">All tracking modes</SelectItem>
              <SelectItem value="CENTRAL">CENTRAL</SelectItem>
              <SelectItem value="WAREHOUSE">WAREHOUSE</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        {isGlobalAdmin ? (
          <Select
            value={warehouseFilter}
            onValueChange={(v) => {
              if (v) {
                setWarehouseFilter(v);
                setCursorStack([null]);
              }
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="ALL">All warehouses</SelectItem>
                {warehouses.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : (
          <div />
        )}

        <Button type="submit" variant="secondary">
          <IconSearch data-icon="inline-start" />
          Filter
        </Button>
      </form>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={6} columns={6} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconBoxSeam />
            </EmptyMedia>
            <EmptyTitle>No variants match your filters</EmptyTitle>
            <EmptyDescription>
              Create catalog variants or clear search filters to view stock.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>SKU / Product</TableHead>
                <TableHead>Mode</TableHead>
                <TableHead className="text-right">On Hand</TableHead>
                <TableHead className="text-right">Reserved</TableHead>
                <TableHead className="text-right">Available</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow
                  key={r.variantId}
                  className="cursor-pointer"
                  onClick={() => void openDetail(r)}
                >
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-mono text-xs font-semibold">
                        {r.sku}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {r.productName}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={r.trackingMode} />
                      {r.trackingMode === "WAREHOUSE" ? (
                        <Badge variant="outline" className="text-[10px]">
                          {r.warehouseCount} loc
                        </Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {formatQuantityDisplay(r.onHand, r.baseUnitCode)}
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums text-muted-foreground">
                    {formatQuantityDisplay(r.reserved, r.baseUnitCode)}
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold tabular-nums">
                    {formatQuantityDisplay(r.available, r.baseUnitCode)}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(r.updatedAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <CursorPagination
            hasPrev={cursorStack.length > 1}
            hasNext={Boolean(nextCursor)}
            onFirst={() => setCursorStack([null])}
            onPrev={() => setCursorStack((s) => (s.length > 1 ? s.slice(0, -1) : s))}
            onNext={() => {
              if (nextCursor) setCursorStack((s) => [...s, nextCursor]);
            }}
            limit={limit}
            onLimitChange={(next) => {
              setLimit(next);
              setCursorStack([null]);
            }}
            itemCount={rows.length}
            loading={loading}
          />
        </div>
      )}

      <Sheet
        open={Boolean(selectedRow)}
        onOpenChange={(o) => !o && setSelectedRow(null)}
      >
        <SheetContent className="overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle className="font-mono">
              {selectedRow?.sku ?? "Variant stock"}
            </SheetTitle>
            <SheetDescription>{selectedRow?.productName}</SheetDescription>
          </SheetHeader>

          <div className="flex flex-col gap-5 px-4 pb-6">
            <ProblemAlert error={detailError} />

            {detailLoading ? (
              <DataTableSkeleton rows={3} columns={3} />
            ) : detail && selectedRow ? (
              <>
                <div className="grid grid-cols-3 gap-3 rounded-lg border p-3 text-center">
                  <div>
                    <div className="text-xs text-muted-foreground">On Hand</div>
                    <div className="font-mono text-base font-semibold tabular-nums">
                      {formatQuantityDisplay(
                        detail.onHand,
                        selectedRow.baseUnitCode,
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">Reserved</div>
                    <div className="font-mono text-base font-semibold tabular-nums">
                      {formatQuantityDisplay(
                        detail.reserved,
                        selectedRow.baseUnitCode,
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">Available</div>
                    <div className="font-mono text-base font-semibold tabular-nums">
                      {formatQuantityDisplay(
                        detail.available,
                        selectedRow.baseUnitCode,
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-lg border p-3">
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">
                      Tracking mode
                    </span>
                    <StatusBadge status={detail.trackingMode} />
                  </div>
                  {isGlobalAdmin && detail.trackingMode === "CENTRAL" ? (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={openSwitchMode}
                    >
                      Switch to WAREHOUSE
                    </Button>
                  ) : null}
                </div>

                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium">
                    Per-Warehouse Breakdown
                  </span>
                  {detail.warehouses.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {detail.trackingMode === "CENTRAL"
                        ? "Stock is held in the global CENTRAL pool (not tied to a warehouse)."
                        : "No warehouse stock rows recorded yet."}
                    </p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Warehouse</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">On Hand</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {detail.warehouses.map((w) => (
                          <TableRow key={w.warehouseId}>
                            <TableCell>
                              <div className="font-medium">{w.name}</div>
                              <div className="font-mono text-xs text-muted-foreground">
                                {w.code}
                              </div>
                            </TableCell>
                            <TableCell>
                              <StatusBadge status={w.status} />
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatQuantityDisplay(
                                w.onHand,
                                selectedRow.baseUnitCode,
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    nativeButton={false}
                    render={
                      <Link
                        href={`/inventory/movements?variantId=${selectedRow.variantId}`}
                      />
                    }
                  >
                    <IconHistory data-icon="inline-start" />
                    View movements
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    nativeButton={false}
                    render={
                      <Link href={`/catalog/products/${selectedRow.productId}`} />
                    }
                  >
                    Open product
                  </Button>
                </div>
              </>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={switchOpen} onOpenChange={setSwitchOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Switch to WAREHOUSE tracking</DialogTitle>
            <DialogDescription>
              Moves any existing CENTRAL on-hand stock into a target warehouse via
              paired CORRECTION movements.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSwitchMode} className="flex flex-col gap-4">
            <Alert variant="destructive">
              <IconAlertTriangle />
              <AlertTitle>Irreversible one-way migration</AlertTitle>
              <AlertDescription>
                Once switched to WAREHOUSE mode, a variant cannot revert to
                CENTRAL mode (<code className="font-mono">TRACKING_MODE_LOCKED</code>).
              </AlertDescription>
            </Alert>
            <ProblemAlert error={switchError} />
            <FieldGroup>
              <Field>
                <FieldLabel>
                  Destination warehouse{" "}
                  {detail && /[1-9]/.test(detail.onHand)
                    ? "(required for existing stock)"
                    : "(optional when zero on-hand)"}
                </FieldLabel>
                <Select
                  value={targetWarehouseId}
                  onValueChange={(v) => v && setTargetWarehouseId(v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select active warehouse" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {activeWarehouses.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          {w.code} — {w.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="sw-note">Note (optional)</FieldLabel>
                <Textarea
                  id="sw-note"
                  rows={2}
                  value={switchNote}
                  onChange={(e) => setSwitchNote(e.target.value)}
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSwitchOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  switching ||
                  Boolean(
                    detail && /[1-9]/.test(detail.onHand) && !targetWarehouseId,
                  )
                }
              >
                {switching ? <Spinner data-icon="inline-start" /> : null}
                Confirm mode switch
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
