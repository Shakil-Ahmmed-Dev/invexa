"use client";

import * as React from "react";
import { IconAlertTriangle, IconArrowsLeftRight, IconPlus } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { CursorPagination } from "@/components/shared/cursor-pagination";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { QuantityInput, validateQuantityString } from "@/components/shared/quantity-input";
import { StatusBadge } from "@/components/shared/status-badge";
import { VariantPicker, type VariantPickerItem } from "@/components/shared/variant-picker";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

interface TransferRow {
  id: string;
  variantId: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  quantity: string;
  status: "PENDING" | "COMPLETED" | "CANCELLED";
  reference: string | null;
  createdBy: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface WarehouseLookup {
  id: string;
  code: string;
  name: string;
  status: "ACTIVE" | "ARCHIVED";
}

interface VariantStockDetail {
  trackingMode: "CENTRAL" | "WAREHOUSE";
  warehouses: Array<{
    warehouseId: string;
    code: string;
    name: string;
    onHand: string;
  }>;
}

export function TransfersView() {
  const { isGlobalAdmin } = useSession();
  const [rows, setRows] = React.useState<TransferRow[]>([]);
  const [warehouses, setWarehouses] = React.useState<WarehouseLookup[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [variantFilter, setVariantFilter] = React.useState<string | null>(null);
  const [warehouseFilter, setWarehouseFilter] = React.useState("ALL");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  // Create modal
  const [createOpen, setCreateOpen] = React.useState(false);
  const [pickedVariant, setPickedVariant] =
    React.useState<VariantPickerItem | null>(null);
  const [variantStock, setVariantStock] =
    React.useState<VariantStockDetail | null>(null);
  const [fromId, setFromId] = React.useState("");
  const [toId, setToId] = React.useState("");
  const [quantity, setQuantity] = React.useState("");
  const [qtyError, setQtyError] = React.useState<string | null>(null);
  const [reference, setReference] = React.useState("");
  const [note, setNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [createError, setCreateError] = React.useState<unknown>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  React.useEffect(() => {
    if (!isGlobalAdmin) return;
    apiFetch<{ data: WarehouseLookup[] }>("/api/v1/warehouses?limit=100")
      .then((res) => setWarehouses(res.data))
      .catch(() => {});
  }, [isGlobalAdmin]);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        data: TransferRow[];
        nextCursor: string | null;
      }>(
        `/api/v1/inventory/transfers${buildQueryString({
          limit,
          cursor: currentCursor,
          variantId: variantFilter ?? undefined,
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
  }, [limit, currentCursor, variantFilter, warehouseFilter]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  const warehouseMap = React.useMemo(
    () => new Map(warehouses.map((w) => [w.id, `${w.code} — ${w.name}`])),
    [warehouses],
  );

  function openCreate() {
    setPickedVariant(null);
    setVariantStock(null);
    const active = warehouses.filter((w) => w.status === "ACTIVE");
    setFromId(active[0]?.id ?? "");
    setToId(active[1]?.id ?? active[0]?.id ?? "");
    setQuantity("");
    setQtyError(null);
    setReference("");
    setNote("");
    setCreateError(null);
    setCreateOpen(true);
  }

  async function handlePickVariant(variant: VariantPickerItem | null) {
    setPickedVariant(variant);
    setVariantStock(null);
    if (!variant) return;
    try {
      const d = await apiFetch<VariantStockDetail>(
        `/api/v1/inventory/variants/${variant.id}`,
      );
      setVariantStock(d);
    } catch (err) {
      setCreateError(err);
    }
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!pickedVariant) return;
    const msg = validateQuantityString(quantity);
    if (msg) {
      setQtyError(msg);
      return;
    }
    setQtyError(null);
    setSaving(true);
    setCreateError(null);
    try {
      await apiFetch("/api/v1/inventory/transfers", {
        method: "POST",
        body: JSON.stringify({
          variantId: pickedVariant.id,
          fromWarehouseId: fromId,
          toWarehouseId: toId,
          quantity: quantity.trim(),
          reference: reference.trim() || undefined,
          note: note.trim() || undefined,
        }),
      });
      toast.add({ type: "success", title: "Warehouse transfer completed" });
      setCreateOpen(false);
      setCursorStack([null]);
      await load();
    } catch (err) {
      setCreateError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Warehouse Transfers"
        description="Immediate warehouse-to-warehouse stock moves via paired TRANSFER_OUT and TRANSFER_IN ledger rows."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Stock Balances", href: "/inventory" },
          { label: "Transfers" },
        ]}
        actions={
          isGlobalAdmin ? (
            <Button size="sm" onClick={openCreate}>
              <IconPlus data-icon="inline-start" />
              New transfer
            </Button>
          ) : null
        }
      />

      <div className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2">
        <VariantPicker
          value={variantFilter}
          onSelect={(v) => {
            setVariantFilter(v?.id ?? null);
            setCursorStack([null]);
          }}
          allowClear
          placeholder="Filter by variant SKU..."
        />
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
                <SelectItem value="ALL">All warehouses (source or dest)</SelectItem>
                {warehouses.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : null}
      </div>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={5} columns={5} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconArrowsLeftRight />
            </EmptyMedia>
            <EmptyTitle>No transfers recorded</EmptyTitle>
            <EmptyDescription>
              Transfers require variants in WAREHOUSE tracking mode.
            </EmptyDescription>
          </EmptyHeader>
          {isGlobalAdmin ? (
            <EmptyContent>
              <Button size="sm" onClick={openCreate}>
                <IconPlus data-icon="inline-start" />
                New transfer
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Status</TableHead>
                <TableHead>From → To</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead>Completed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={t.id}>
                  <TableCell>
                    <StatusBadge status={t.status} />
                  </TableCell>
                  <TableCell className="text-sm">
                    {warehouseMap.get(t.fromWarehouseId) ??
                      t.fromWarehouseId.slice(0, 8)}{" "}
                    →{" "}
                    {warehouseMap.get(t.toWarehouseId) ??
                      t.toWarehouseId.slice(0, 8)}
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {formatQuantityDisplay(t.quantity)}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {t.reference ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(t.completedAt ?? t.createdAt)}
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

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create warehouse transfer</DialogTitle>
            <DialogDescription>
              Transfers require a variant in WAREHOUSE tracking mode.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="flex flex-col gap-4">
            <ProblemAlert error={createError} />
            {variantStock?.trackingMode === "CENTRAL" ? (
              <Alert variant="destructive">
                <IconAlertTriangle />
                <AlertTitle>CENTRAL tracking mode</AlertTitle>
                <AlertDescription>
                  Switch this variant to WAREHOUSE mode under Stock Balances
                  before transferring between warehouses.
                </AlertDescription>
              </Alert>
            ) : null}

            <FieldGroup>
              <Field>
                <FieldLabel>Variant</FieldLabel>
                <VariantPicker
                  value={pickedVariant?.id ?? null}
                  onSelect={(v) => void handlePickVariant(v)}
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel>From warehouse</FieldLabel>
                  <Select value={fromId} onValueChange={(v) => v && setFromId(v)}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {warehouses.map((w) => (
                          <SelectItem key={w.id} value={w.id}>
                            {w.code} — {w.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>To warehouse</FieldLabel>
                  <Select value={toId} onValueChange={(v) => v && setToId(v)}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {warehouses
                          .filter((w) => w.status === "ACTIVE")
                          .map((w) => (
                            <SelectItem key={w.id} value={w.id}>
                              {w.code} — {w.name}
                            </SelectItem>
                          ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>

              <Field data-invalid={Boolean(qtyError) || undefined}>
                <FieldLabel htmlFor="tr-qty">Quantity</FieldLabel>
                <QuantityInput
                  id="tr-qty"
                  value={quantity}
                  onChange={setQuantity}
                  unitCode={pickedVariant?.baseUnitCode}
                  invalid={Boolean(qtyError)}
                />
                {qtyError ? <FieldError>{qtyError}</FieldError> : null}
              </Field>

              <Field>
                <FieldLabel htmlFor="tr-ref">Reference (optional)</FieldLabel>
                <Input
                  id="tr-ref"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="tr-note">Note (optional)</FieldLabel>
                <Textarea
                  id="tr-note"
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  saving ||
                  !pickedVariant ||
                  !fromId ||
                  !toId ||
                  fromId === toId ||
                  variantStock?.trackingMode === "CENTRAL"
                }
              >
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Execute transfer
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
