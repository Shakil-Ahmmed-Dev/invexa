"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { IconHistory, IconPlus } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { CursorPagination } from "@/components/shared/cursor-pagination";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { QuantityInput, validateQuantityString } from "@/components/shared/quantity-input";
import { StatusBadge } from "@/components/shared/status-badge";
import { VariantPicker, type VariantPickerItem } from "@/components/shared/variant-picker";
import { Button } from "@/components/ui/button";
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
  FieldDescription,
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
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

interface MovementRow {
  id: string;
  variantId: string;
  warehouseId: string | null;
  movementType: string;
  quantityDelta: string;
  quantityBefore: string;
  quantityAfter: string;
  sourceType: string | null;
  sourceId: string | null;
  reasonCode: string | null;
  note: string | null;
  actorId: string | null;
  createdAt: string;
}

interface WarehouseLookup {
  id: string;
  code: string;
  name: string;
  status: "ACTIVE" | "ARCHIVED";
}

interface VariantStockSnapshot {
  variantId: string;
  trackingMode: "CENTRAL" | "WAREHOUSE";
  onHand: string;
  reserved: string;
  available: string;
}

const ALL_MOVEMENT_TYPES = [
  "OPENING",
  "ADJUSTMENT",
  "WRITE_OFF",
  "CORRECTION",
  "TRANSFER_OUT",
  "TRANSFER_IN",
  "FULFILLMENT",
  "RETURN_RESTOCK",
] as const;

export function MovementsView() {
  const { isGlobalAdmin } = useSession();
  const searchParams = useSearchParams();
  const initialVariantId = searchParams.get("variantId");

  const [rows, setRows] = React.useState<MovementRow[]>([]);
  const [warehouses, setWarehouses] = React.useState<WarehouseLookup[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [variantFilter, setVariantFilter] = React.useState<string | null>(
    initialVariantId,
  );
  const [warehouseFilter, setWarehouseFilter] = React.useState("ALL");
  const [typeFilter, setTypeFilter] = React.useState("ALL");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  // Post movement sheet
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [pickedVariant, setPickedVariant] =
    React.useState<VariantPickerItem | null>(null);
  const [stockSnap, setStockSnap] = React.useState<VariantStockSnapshot | null>(
    null,
  );
  const [loadingSnap, setLoadingSnap] = React.useState(false);
  const [warehouseId, setWarehouseId] = React.useState("");
  const [movementType, setMovementType] = React.useState<
    "OPENING" | "ADJUSTMENT" | "WRITE_OFF" | "CORRECTION"
  >("OPENING");
  const [quantityDelta, setQuantityDelta] = React.useState("");
  const [qtyError, setQtyError] = React.useState<string | null>(null);
  const [reasonCode, setReasonCode] = React.useState("");
  const [note, setNote] = React.useState("");
  const [posting, setPosting] = React.useState(false);
  const [postError, setPostError] = React.useState<unknown>(null);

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
        data: MovementRow[];
        nextCursor: string | null;
      }>(
        `/api/v1/inventory/movements${buildQueryString({
          limit,
          cursor: currentCursor,
          variantId: variantFilter ?? undefined,
          warehouseId: warehouseFilter === "ALL" ? undefined : warehouseFilter,
          movementType: typeFilter === "ALL" ? undefined : typeFilter,
        })}`,
      );
      setRows(res.data);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [limit, currentCursor, variantFilter, warehouseFilter, typeFilter]);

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

  function openPostSheet() {
    setPickedVariant(null);
    setStockSnap(null);
    setWarehouseId(warehouses[0]?.id ?? "");
    setMovementType("OPENING");
    setQuantityDelta("");
    setQtyError(null);
    setReasonCode("");
    setNote("");
    setPostError(null);
    setSheetOpen(true);
  }

  async function handleSelectFormVariant(variant: VariantPickerItem | null) {
    setPickedVariant(variant);
    setStockSnap(null);
    if (!variant) return;
    setLoadingSnap(true);
    try {
      const snap = await apiFetch<VariantStockSnapshot>(
        `/api/v1/inventory/variants/${variant.id}`,
      );
      setStockSnap(snap);
    } catch (err) {
      setPostError(err);
    } finally {
      setLoadingSnap(false);
    }
  }

  async function handlePost(event: React.FormEvent) {
    event.preventDefault();
    if (!pickedVariant) return;

    const baseValidation = validateQuantityString(quantityDelta, {
      allowNegative: movementType !== "OPENING",
    });
    if (baseValidation) {
      setQtyError(baseValidation);
      return;
    }
    const trimmedQty = quantityDelta.trim();
    if (movementType === "WRITE_OFF" && !trimmedQty.startsWith("-")) {
      setQtyError("WRITE_OFF delta must be negative (e.g. -5.000).");
      return;
    }
    if (movementType === "OPENING" && trimmedQty.startsWith("-")) {
      setQtyError("OPENING delta must be positive.");
      return;
    }
    setQtyError(null);
    setPosting(true);
    setPostError(null);
    try {
      await apiFetch<MovementRow>("/api/v1/inventory/movements", {
        method: "POST",
        body: JSON.stringify({
          variantId: pickedVariant.id,
          warehouseId:
            stockSnap?.trackingMode === "WAREHOUSE" ? warehouseId : undefined,
          movementType,
          quantityDelta: trimmedQty,
          reasonCode: reasonCode.trim() || undefined,
          note: note.trim() || undefined,
        }),
      });
      toast.add({
        type: "success",
        title: "Stock movement recorded",
        description: `${pickedVariant.sku} (${movementType})`,
      });
      setSheetOpen(false);
      setCursorStack([null]);
      await load();
    } catch (err) {
      setPostError(err);
    } finally {
      setPosting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Stock Movements"
        description="Append-only inventory ledger recording every physical balance change."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Stock Balances", href: "/inventory" },
          { label: "Movements" },
        ]}
        actions={
          isGlobalAdmin ? (
            <Button size="sm" onClick={openPostSheet}>
              <IconPlus data-icon="inline-start" />
              Post movement
            </Button>
          ) : null
        }
      />

      <div className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-3">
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
                <SelectItem value="ALL">All warehouses</SelectItem>
                {warehouses.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : null}

        <Select
          value={typeFilter}
          onValueChange={(v) => {
            if (v) {
              setTypeFilter(v);
              setCursorStack([null]);
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">All movement types</SelectItem>
              {ALL_MOVEMENT_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {t}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={6} columns={6} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconHistory />
            </EmptyMedia>
            <EmptyTitle>No stock movements found</EmptyTitle>
            <EmptyDescription>
              Post an OPENING or ADJUSTMENT movement to record physical stock.
            </EmptyDescription>
          </EmptyHeader>
          {isGlobalAdmin ? (
            <EmptyContent>
              <Button size="sm" onClick={openPostSheet}>
                <IconPlus data-icon="inline-start" />
                Post movement
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>Variant / Warehouse</TableHead>
                <TableHead className="text-right">Delta</TableHead>
                <TableHead className="text-right">Before → After</TableHead>
                <TableHead>Reason / Note</TableHead>
                <TableHead>Recorded</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((m) => (
                <TableRow key={m.id}>
                  <TableCell>
                    <StatusBadge status={m.movementType} />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-mono text-xs">
                        {m.variantId.slice(0, 8)}…
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {m.warehouseId
                          ? (warehouseMap.get(m.warehouseId) ??
                            m.warehouseId.slice(0, 8))
                          : "CENTRAL POOL"}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold tabular-nums">
                    {formatQuantityDisplay(m.quantityDelta)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {formatQuantityDisplay(m.quantityBefore)} →{" "}
                    <span className="text-foreground">
                      {formatQuantityDisplay(m.quantityAfter)}
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="flex max-w-xs flex-col">
                      <span className="font-mono text-xs">
                        {m.reasonCode ?? m.sourceType ?? "—"}
                      </span>
                      {m.note ? (
                        <span className="truncate text-xs text-muted-foreground">
                          {m.note}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(m.createdAt)}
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

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>Post stock movement</SheetTitle>
            <SheetDescription>
              Quantities use canonical base-unit decimal strings up to 3
              fractional digits.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handlePost} className="flex flex-col gap-5 px-4 pb-6">
            <ProblemAlert error={postError} />
            <FieldGroup>
              <Field>
                <FieldLabel>Variant</FieldLabel>
                <VariantPicker
                  value={pickedVariant?.id ?? null}
                  onSelect={(v) => void handleSelectFormVariant(v)}
                />
              </Field>

              {loadingSnap ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Spinner /> Loading variant tracking mode...
                </div>
              ) : stockSnap ? (
                <div className="flex items-center justify-between rounded-lg border bg-muted/40 p-3 text-xs">
                  <div className="flex items-center gap-2">
                    <span>Mode:</span>
                    <StatusBadge status={stockSnap.trackingMode} />
                  </div>
                  <span className="font-mono tabular-nums">
                    On hand: {stockSnap.onHand} · Reserved: {stockSnap.reserved}
                  </span>
                </div>
              ) : null}

              {stockSnap?.trackingMode === "WAREHOUSE" ? (
                <Field>
                  <FieldLabel>Warehouse (required)</FieldLabel>
                  <Select
                    value={warehouseId}
                    onValueChange={(v) => v && setWarehouseId(v)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select warehouse" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {warehouses.map((w) => (
                          <SelectItem key={w.id} value={w.id}>
                            {w.code} — {w.name}{" "}
                            {w.status === "ARCHIVED" ? "(ARCHIVED)" : ""}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              ) : null}

              <Field>
                <FieldLabel>Movement type</FieldLabel>
                <Select
                  value={movementType}
                  onValueChange={(v) =>
                    v &&
                    setMovementType(
                      v as "OPENING" | "ADJUSTMENT" | "WRITE_OFF" | "CORRECTION",
                    )
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="OPENING">OPENING (+)</SelectItem>
                      <SelectItem value="ADJUSTMENT">ADJUSTMENT (+ / -)</SelectItem>
                      <SelectItem value="WRITE_OFF">WRITE_OFF (-)</SelectItem>
                      <SelectItem value="CORRECTION">CORRECTION (+ / -)</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field data-invalid={Boolean(qtyError) || undefined}>
                <FieldLabel htmlFor="mv-qty">Quantity delta</FieldLabel>
                <QuantityInput
                  id="mv-qty"
                  value={quantityDelta}
                  onChange={setQuantityDelta}
                  unitCode={pickedVariant?.baseUnitCode}
                  allowNegative={movementType !== "OPENING"}
                  placeholder={movementType === "WRITE_OFF" ? "-5.000" : "10.000"}
                  invalid={Boolean(qtyError)}
                />
                {qtyError ? (
                  <FieldError>{qtyError}</FieldError>
                ) : (
                  <FieldDescription>
                    {movementType === "WRITE_OFF"
                      ? "Prefix negative values with '-'."
                      : "Positive or signed decimal string."}
                  </FieldDescription>
                )}
              </Field>

              <Field>
                <FieldLabel htmlFor="mv-reason">Reason code (optional)</FieldLabel>
                <Input
                  id="mv-reason"
                  value={reasonCode}
                  onChange={(e) => setReasonCode(e.target.value)}
                  placeholder="CYCLE_COUNT"
                  className="font-mono"
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="mv-note">Note (optional)</FieldLabel>
                <Textarea
                  id="mv-note"
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Field>
            </FieldGroup>

            <SheetFooter className="px-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSheetOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  posting ||
                  !pickedVariant ||
                  (stockSnap?.trackingMode === "WAREHOUSE" && !warehouseId)
                }
              >
                {posting ? <Spinner data-icon="inline-start" /> : null}
                Post movement
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
