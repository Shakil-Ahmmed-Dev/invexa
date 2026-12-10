"use client";

import * as React from "react";
import { IconAdjustments, IconPlus } from "@tabler/icons-react";
import { CursorPagination } from "@/components/shared/cursor-pagination";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { MoneyInput, validateMoneyString } from "@/components/shared/money-input";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { VariantPicker, type VariantPickerItem } from "@/components/shared/variant-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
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
import { Label } from "@/components/ui/label";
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
import { Switch } from "@/components/ui/switch";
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
import { formatDateTime, formatMoneyDisplay } from "@/lib/format";

export interface StoreProductItem {
  storeId: string;
  variantId: string;
  enabled: boolean;
  price: string | null;
  currency: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  product: {
    id: string;
    name: string;
    slug: string;
    status: string;
  };
  variant: {
    id: string;
    sku: string;
    barcode: string | null;
    baseUnitCode: string;
    measurementDimension: string;
    status: string;
  };
  updatedAt: string | null;
}

export function StoreProductsTab({
  storeId,
  canWrite,
}: {
  storeId: string;
  canWrite: boolean;
}) {
  const [rows, setRows] = React.useState<StoreProductItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [enabledFilter, setEnabledFilter] = React.useState("ALL");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  // Override sheet state
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [pickingVariantId, setPickingVariantId] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<StoreProductItem | null>(null);
  const [loadingEffective, setLoadingEffective] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<unknown>(null);

  const [enabled, setEnabled] = React.useState(false);
  const [price, setPrice] = React.useState("");
  const [priceError, setPriceError] = React.useState<string | null>(null);
  const [titleOverride, setTitleOverride] = React.useState<string | null>(null);
  const [descOverride, setDescOverride] = React.useState<string | null>(null);
  const [imgOverride, setImgOverride] = React.useState<string | null>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        data: StoreProductItem[];
        nextCursor: string | null;
      }>(
        `/api/v1/stores/${storeId}/products${buildQueryString({
          limit,
          cursor: currentCursor,
          enabled:
            enabledFilter === "ALL"
              ? undefined
              : enabledFilter === "ENABLED"
                ? "true"
                : "false",
        })}`,
      );
      setRows(res.data);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [storeId, limit, currentCursor, enabledFilter]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  function hydrateEditor(item: StoreProductItem) {
    setEditing(item);
    setEnabled(item.enabled);
    setPrice(item.price ?? "");
    setPriceError(null);
    setSaveError(null);
    setTitleOverride(item.title !== item.product.name ? item.title : null);
    setDescOverride(item.description);
    setImgOverride(item.imageUrl);
  }

  function openExisting(item: StoreProductItem) {
    setPickingVariantId(item.variantId);
    hydrateEditor(item);
    setSheetOpen(true);
  }

  function openConfigureNew() {
    setPickingVariantId(null);
    setEditing(null);
    setSaveError(null);
    setPriceError(null);
    setSheetOpen(true);
  }

  async function handleSelectVariant(variant: VariantPickerItem | null) {
    if (!variant) {
      setPickingVariantId(null);
      setEditing(null);
      return;
    }
    setPickingVariantId(variant.id);
    setLoadingEffective(true);
    setSaveError(null);
    try {
      const effective = await apiFetch<StoreProductItem>(
        `/api/v1/stores/${storeId}/products/${variant.id}`,
      );
      hydrateEditor(effective);
    } catch (err) {
      setSaveError(err);
    } finally {
      setLoadingEffective(false);
    }
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const msg = validateMoneyString(price, editing.currency, {
      required: enabled,
    });
    if (msg) {
      setPriceError(msg);
      return;
    }
    setPriceError(null);
    setSaving(true);
    setSaveError(null);
    try {
      await apiFetch<StoreProductItem>(
        `/api/v1/stores/${storeId}/products/${editing.variantId}`,
        {
          method: "PUT",
          body: JSON.stringify({
            enabled,
            price: price.trim() || null,
            title: titleOverride === null ? null : titleOverride.trim() || null,
            description:
              descOverride === null ? null : descOverride.trim() || null,
            imageUrl: imgOverride === null ? null : imgOverride.trim() || null,
          }),
        },
      );
      toast.add({
        type: "success",
        title: "Store product saved",
        description: `${editing.variant.sku} updated.`,
      });
      setSheetOpen(false);
      await load();
    } catch (err) {
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select
          value={enabledFilter}
          onValueChange={(v) => {
            if (v) {
              setEnabledFilter(v);
              setCursorStack([null]);
            }
          }}
        >
          <SelectTrigger size="sm" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">All configured SKUs</SelectItem>
              <SelectItem value="ENABLED">Enabled only</SelectItem>
              <SelectItem value="DISABLED">Disabled only</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        {canWrite ? (
          <Button size="sm" onClick={openConfigureNew}>
            <IconPlus data-icon="inline-start" />
            Configure variant
          </Button>
        ) : null}
      </div>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={5} columns={5} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No store products configured</EmptyTitle>
            <EmptyDescription>
              Assign prices and enable global variants to sell them in this
              store.
            </EmptyDescription>
          </EmptyHeader>
          {canWrite ? (
            <EmptyContent>
              <Button size="sm" onClick={openConfigureNew}>
                <IconPlus data-icon="inline-start" />
                Configure variant
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product / SKU</TableHead>
                <TableHead>Price</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Updated</TableHead>
                {canWrite ? (
                  <TableHead className="text-right">Action</TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((item) => (
                <TableRow key={item.variantId}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">{item.title}</span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {item.variant.sku} · {item.variant.baseUnitCode}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-sm tabular-nums">
                    {formatMoneyDisplay(item.price, item.currency)}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge
                        status={item.enabled ? "ACTIVE" : "DRAFT"}
                        label={item.enabled ? "Enabled" : "Disabled"}
                      />
                      {item.title !== item.product.name ? (
                        <Badge variant="outline" className="text-[10px]">
                          Title override
                        </Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(item.updatedAt)}
                  </TableCell>
                  {canWrite ? (
                    <TableCell className="text-right">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => openExisting(item)}
                      >
                        <IconAdjustments data-icon="inline-start" />
                        Edit
                      </Button>
                    </TableCell>
                  ) : null}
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
            <SheetTitle>Configure store product</SheetTitle>
            <SheetDescription>
              Selling price is store-only; descriptive overrides inherit global
              catalog defaults when cleared.
            </SheetDescription>
          </SheetHeader>

          <form onSubmit={handleSave} className="flex flex-col gap-5 px-4 pb-6">
            <ProblemAlert error={saveError} />

            <Field>
              <FieldLabel>Variant</FieldLabel>
              <VariantPicker
                value={pickingVariantId}
                selectedLabel={
                  editing
                    ? `${editing.variant.sku} — ${editing.product.name}`
                    : undefined
                }
                onSelect={(v) => void handleSelectVariant(v)}
                disabled={Boolean(editing && rows.some((r) => r.variantId === editing.variantId))}
              />
            </Field>

            {loadingEffective ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner />
                Resolving effective product...
              </div>
            ) : editing ? (
              <FieldGroup>
                <div className="flex items-center justify-between rounded-lg border p-3">
                  <div className="flex flex-col gap-0.5">
                    <Label htmlFor="sp-enabled">Enabled in store</Label>
                    <span className="text-xs text-muted-foreground">
                      Enabling requires a valid selling price.
                    </span>
                  </div>
                  <Switch
                    id="sp-enabled"
                    checked={enabled}
                    onCheckedChange={setEnabled}
                  />
                </div>

                <Field data-invalid={Boolean(priceError) || undefined}>
                  <FieldLabel htmlFor="sp-price">
                    Selling price ({editing.currency})
                  </FieldLabel>
                  <MoneyInput
                    id="sp-price"
                    value={price}
                    onChange={setPrice}
                    currencyCode={editing.currency}
                    invalid={Boolean(priceError)}
                  />
                  {priceError ? <FieldError>{priceError}</FieldError> : null}
                </Field>

                <Field>
                  <div className="flex items-center justify-between">
                    <FieldLabel htmlFor="sp-title">
                      Title override{" "}
                      <Badge variant="outline" className="text-[10px]">
                        {titleOverride === null ? "Inherited" : "Overridden"}
                      </Badge>
                    </FieldLabel>
                    {titleOverride !== null ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => setTitleOverride(null)}
                      >
                        Reset to default
                      </Button>
                    ) : null}
                  </div>
                  <Input
                    id="sp-title"
                    placeholder={editing.product.name}
                    value={titleOverride ?? ""}
                    onChange={(e) => setTitleOverride(e.target.value)}
                  />
                  <FieldDescription>
                    Global title: {editing.product.name}
                  </FieldDescription>
                </Field>

                <Field>
                  <div className="flex items-center justify-between">
                    <FieldLabel htmlFor="sp-desc">
                      Description override
                    </FieldLabel>
                    {descOverride !== null ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => setDescOverride(null)}
                      >
                        Clear override
                      </Button>
                    ) : null}
                  </div>
                  <Textarea
                    id="sp-desc"
                    rows={3}
                    placeholder="Inherit global description"
                    value={descOverride ?? ""}
                    onChange={(e) => setDescOverride(e.target.value)}
                  />
                </Field>

                <Field>
                  <div className="flex items-center justify-between">
                    <FieldLabel htmlFor="sp-img">Image URL override</FieldLabel>
                    {imgOverride !== null ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => setImgOverride(null)}
                      >
                        Clear override
                      </Button>
                    ) : null}
                  </div>
                  <Input
                    id="sp-img"
                    placeholder="Inherit global image URL"
                    value={imgOverride ?? ""}
                    onChange={(e) => setImgOverride(e.target.value)}
                  />
                </Field>
              </FieldGroup>
            ) : null}

            <SheetFooter className="px-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSheetOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={!editing || saving}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Save override
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
