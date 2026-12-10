"use client";

import * as React from "react";
import { IconPlus, IconReceiptRefund, IconSearch } from "@tabler/icons-react";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { toast } from "@/components/ui/toast";
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { formatDateTime, formatQuantityDisplay } from "@/lib/format";
import type { ReturnShape } from "@/modules/returns/schemas";

interface StoreWarehouseGrant {
  warehouseId: string;
  isDefault: boolean;
  warehouse: {
    id: string;
    name: string;
    code: string;
  };
}

export function ReturnsView() {
  const { stores, activeStoreId, canWriteStore } = useSession();

  const [rows, setRows] = React.useState<ReturnShape[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [storeFilter, setStoreFilter] = React.useState("ALL");
  const [variantFilter, setVariantFilter] = React.useState<string | null>(null);
  const [dispositionFilter, setDispositionFilter] = React.useState("ALL");
  const [orderInput, setOrderInput] = React.useState("");
  const [orderFilter, setOrderFilter] = React.useState("");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  // Record return sheet
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [formStoreId, setFormStoreId] = React.useState(activeStoreId ?? "");
  const [pickedVariant, setPickedVariant] =
    React.useState<VariantPickerItem | null>(null);
  const [trackingMode, setTrackingMode] = React.useState<
    "CENTRAL" | "WAREHOUSE" | null
  >(null);
  const [storeWarehouses, setStoreWarehouses] = React.useState<
    StoreWarehouseGrant[]
  >([]);
  const [warehouseId, setWarehouseId] = React.useState("");
  const [quantity, setQuantity] = React.useState("");
  const [qtyError, setQtyError] = React.useState<string | null>(null);
  const [disposition, setDisposition] = React.useState<"RESTOCK" | "WRITE_OFF">(
    "RESTOCK",
  );
  const [reasonCode, setReasonCode] = React.useState("");
  const [externalOrderId, setExternalOrderId] = React.useState("");
  const [fulfillmentId, setFulfillmentId] = React.useState("");
  const [note, setNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<unknown>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  const storeMap = React.useMemo(
    () => new Map(stores.map((s) => [s.storeId, s.storeName])),
    [stores],
  );

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        data: ReturnShape[];
        nextCursor: string | null;
      }>(
        `/api/v1/returns${buildQueryString({
          limit,
          cursor: currentCursor,
          storeId: storeFilter === "ALL" ? undefined : storeFilter,
          variantId: variantFilter ?? undefined,
          disposition:
            dispositionFilter === "ALL" ? undefined : dispositionFilter,
          externalOrderId: orderFilter || undefined,
        })}`,
      );
      setRows(res.data);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [
    limit,
    currentCursor,
    storeFilter,
    variantFilter,
    dispositionFilter,
    orderFilter,
  ]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  React.useEffect(() => {
    if (!sheetOpen || !formStoreId) return;
    apiFetch<{ data: StoreWarehouseGrant[] }>(
      `/api/v1/stores/${formStoreId}/warehouses`,
    )
      .then((res) => {
        setStoreWarehouses(res.data);
        const def = res.data.find((w) => w.isDefault) ?? res.data[0];
        setWarehouseId(def?.warehouseId ?? "");
      })
      .catch(() => setStoreWarehouses([]));
  }, [sheetOpen, formStoreId]);

  const writableStores = stores.filter((s) => canWriteStore(s.storeId));

  function openSheet() {
    const defaultStore =
      (activeStoreId && canWriteStore(activeStoreId)
        ? activeStoreId
        : writableStores[0]?.storeId) ?? "";
    setFormStoreId(defaultStore);
    setPickedVariant(null);
    setTrackingMode(null);
    setQuantity("");
    setQtyError(null);
    setDisposition("RESTOCK");
    setReasonCode("");
    setExternalOrderId("");
    setFulfillmentId("");
    setNote("");
    setSaveError(null);
    setSheetOpen(true);
  }

  async function handleSelectVariant(v: VariantPickerItem | null) {
    setPickedVariant(v);
    setTrackingMode(null);
    if (!v) return;
    try {
      const snap = await apiFetch<{ trackingMode: "CENTRAL" | "WAREHOUSE" }>(
        `/api/v1/inventory/variants/${v.id}`,
      );
      setTrackingMode(snap.trackingMode);
    } catch {
      setTrackingMode(null);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!pickedVariant || !formStoreId) return;
    const msg = validateQuantityString(quantity);
    if (msg) {
      setQtyError(msg);
      return;
    }
    setQtyError(null);
    setSaving(true);
    setSaveError(null);
    try {
      await apiFetch<ReturnShape>("/api/v1/returns", {
        method: "POST",
        body: JSON.stringify({
          storeId: formStoreId,
          variantId: pickedVariant.id,
          quantity: quantity.trim(),
          disposition,
          reasonCode: reasonCode.trim(),
          warehouseId:
            disposition === "RESTOCK" && trackingMode === "WAREHOUSE"
              ? warehouseId || null
              : null,
          fulfillmentId: fulfillmentId.trim() || null,
          externalOrderId: externalOrderId.trim() || null,
          note: note.trim() || null,
        }),
      });
      toast.add({
        type: "success",
        title: "Return recorded",
        description: `${pickedVariant.sku} (${disposition})`,
      });
      setSheetOpen(false);
      setCursorStack([null]);
      await load();
    } catch (err) {
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Stock Returns"
        description="Append-only return records. RESTOCK increases physical stock and writes a RETURN_RESTOCK movement; WRITE_OFF records loss without altering stock."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Returns" },
        ]}
        actions={
          writableStores.length > 0 ? (
            <Button size="sm" onClick={openSheet}>
              <IconPlus data-icon="inline-start" />
              Record return
            </Button>
          ) : null
        }
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setOrderFilter(orderInput.trim());
          setCursorStack([null]);
        }}
        className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-5"
      >
        <Select
          value={storeFilter}
          onValueChange={(v) => {
            if (v) {
              setStoreFilter(v);
              setCursorStack([null]);
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">All accessible stores</SelectItem>
              {stores.map((s) => (
                <SelectItem key={s.storeId} value={s.storeId}>
                  {s.storeName}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <VariantPicker
          value={variantFilter}
          onSelect={(v) => {
            setVariantFilter(v?.id ?? null);
            setCursorStack([null]);
          }}
          allowClear
          placeholder="Filter by variant SKU..."
        />

        <Select
          value={dispositionFilter}
          onValueChange={(v) => {
            if (v) {
              setDispositionFilter(v);
              setCursorStack([null]);
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">All dispositions</SelectItem>
              <SelectItem value="RESTOCK">RESTOCK</SelectItem>
              <SelectItem value="WRITE_OFF">WRITE_OFF</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        <Input
          placeholder="External Order ID..."
          value={orderInput}
          onChange={(e) => setOrderInput(e.target.value)}
          className="font-mono"
        />

        <Button type="submit" variant="secondary">
          <IconSearch data-icon="inline-start" />
          Filter
        </Button>
      </form>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={5} columns={5} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconReceiptRefund />
            </EmptyMedia>
            <EmptyTitle>No returns found</EmptyTitle>
            <EmptyDescription>
              Record customer or courier returns with RESTOCK or WRITE_OFF
              disposition.
            </EmptyDescription>
          </EmptyHeader>
          {writableStores.length > 0 ? (
            <EmptyContent>
              <Button size="sm" onClick={openSheet}>
                <IconPlus data-icon="inline-start" />
                Record return
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Disposition</TableHead>
                <TableHead>Store</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                <TableHead>Reason / Order</TableHead>
                <TableHead>Recorded</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <StatusBadge status={r.disposition} />
                  </TableCell>
                  <TableCell className="text-sm">
                    {storeMap.get(r.storeId) ?? r.storeId.slice(0, 8)}
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {formatQuantityDisplay(r.quantity)}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-mono text-xs">{r.reasonCode}</span>
                      {r.externalOrderId ? (
                        <span className="font-mono text-xs text-muted-foreground">
                          Order: {r.externalOrderId}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(r.createdAt)}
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
            <SheetTitle>Record return</SheetTitle>
            <SheetDescription>
              Emits a return.recorded outbox event in the same transaction.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleSubmit} className="flex flex-col gap-5 px-4 pb-6">
            <ProblemAlert error={saveError} />
            <FieldGroup>
              <Field>
                <FieldLabel>Store</FieldLabel>
                <Select
                  value={formStoreId}
                  onValueChange={(v) => v && setFormStoreId(v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {writableStores.map((s) => (
                        <SelectItem key={s.storeId} value={s.storeId}>
                          {s.storeName}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel>Variant</FieldLabel>
                <VariantPicker
                  value={pickedVariant?.id ?? null}
                  onSelect={(v) => void handleSelectVariant(v)}
                />
              </Field>

              <Field>
                <FieldLabel>Disposition</FieldLabel>
                <ToggleGroup
                  multiple={false}
                  variant="outline"
                  value={[disposition]}
                  onValueChange={(next) => {
                    const val = next[0];
                    if (val === "RESTOCK" || val === "WRITE_OFF") {
                      setDisposition(val);
                    }
                  }}
                >
                  <ToggleGroupItem value="RESTOCK">RESTOCK</ToggleGroupItem>
                  <ToggleGroupItem value="WRITE_OFF">WRITE_OFF</ToggleGroupItem>
                </ToggleGroup>
                <FieldDescription>
                  {disposition === "RESTOCK"
                    ? "Increases physical on-hand stock via RETURN_RESTOCK."
                    : "Logs damaged/unusable return without restoring sellable stock."}
                </FieldDescription>
              </Field>

              {disposition === "RESTOCK" && trackingMode === "WAREHOUSE" ? (
                <Field>
                  <FieldLabel>Restock warehouse (required)</FieldLabel>
                  <Select
                    value={warehouseId}
                    onValueChange={(v) => v && setWarehouseId(v)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select warehouse" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {storeWarehouses.map((w) => (
                          <SelectItem key={w.warehouseId} value={w.warehouseId}>
                            {w.warehouse.code} — {w.warehouse.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              ) : null}

              <Field data-invalid={Boolean(qtyError) || undefined}>
                <FieldLabel htmlFor="ret-qty">Quantity</FieldLabel>
                <QuantityInput
                  id="ret-qty"
                  value={quantity}
                  onChange={setQuantity}
                  unitCode={pickedVariant?.baseUnitCode}
                  invalid={Boolean(qtyError)}
                />
                {qtyError ? <FieldError>{qtyError}</FieldError> : null}
              </Field>

              <Field>
                <FieldLabel htmlFor="ret-reason">Reason code</FieldLabel>
                <Input
                  id="ret-reason"
                  value={reasonCode}
                  onChange={(e) => setReasonCode(e.target.value)}
                  placeholder="CUSTOMER_RETURN"
                  className="font-mono"
                  required
                />
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="ret-order">
                    External Order ID (opt.)
                  </FieldLabel>
                  <Input
                    id="ret-order"
                    value={externalOrderId}
                    onChange={(e) => setExternalOrderId(e.target.value)}
                    className="font-mono"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="ret-ful">
                    Fulfillment ID (opt.)
                  </FieldLabel>
                  <Input
                    id="ret-ful"
                    value={fulfillmentId}
                    onChange={(e) => setFulfillmentId(e.target.value)}
                    className="font-mono"
                  />
                </Field>
              </div>

              <Field>
                <FieldLabel htmlFor="ret-note">Note (optional)</FieldLabel>
                <Textarea
                  id="ret-note"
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
                  saving ||
                  !pickedVariant ||
                  !formStoreId ||
                  (disposition === "RESTOCK" &&
                    trackingMode === "WAREHOUSE" &&
                    !warehouseId)
                }
              >
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Record return
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
