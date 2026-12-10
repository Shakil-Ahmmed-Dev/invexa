"use client";

import * as React from "react";
import Link from "next/link";
import { IconFileAnalytics, IconPlus, IconSearch, IconTrash } from "@tabler/icons-react";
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
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import { toast } from "@/components/ui/toast";
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import type { ReservationShape } from "@/modules/reservations/schemas";

interface LineDraft {
  key: number;
  variant: VariantPickerItem | null;
  quantity: string;
}

export function ReservationsView({
  fixedStoreId,
}: {
  fixedStoreId?: string;
}) {
  const { stores, activeStoreId, canWriteStore } = useSession();
  const [selectedStoreId, setSelectedStoreId] = React.useState("");
  const storeId = fixedStoreId ?? (selectedStoreId || activeStoreId || "");

  const [rows, setRows] = React.useState<ReservationShape[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [orderInput, setOrderInput] = React.useState("");
  const [orderFilter, setOrderFilter] = React.useState("");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  // Create reservation modal
  const [createOpen, setCreateOpen] = React.useState(false);
  const [externalOrderId, setExternalOrderId] = React.useState("");
  const [lines, setLines] = React.useState<LineDraft[]>([
    { key: 1, variant: null, quantity: "1.000" },
  ]);
  const [lineError, setLineError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<unknown>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  const load = React.useCallback(async () => {
    if (!storeId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        data: ReservationShape[];
        nextCursor: string | null;
      }>(
        `/api/v1/stores/${storeId}/reservations${buildQueryString({
          limit,
          cursor: currentCursor,
          status: statusFilter === "ALL" ? undefined : statusFilter,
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
  }, [storeId, limit, currentCursor, statusFilter, orderFilter]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  const canWrite = canWriteStore(storeId);

  function openCreate() {
    setExternalOrderId("");
    setLines([{ key: Date.now(), variant: null, quantity: "1.000" }]);
    setLineError(null);
    setCreateError(null);
    setCreateOpen(true);
  }

  function addLine() {
    setLines((prev) => [
      ...prev,
      { key: Date.now() + prev.length, variant: null, quantity: "1.000" },
    ]);
  }

  function removeLine(key: number) {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!storeId) return;

    const seen = new Set<string>();
    const payloadItems: Array<{ variantId: string; quantity: string }> = [];

    for (const line of lines) {
      if (!line.variant) {
        setLineError("Select a variant for every reservation line.");
        return;
      }
      if (seen.has(line.variant.id)) {
        setLineError(`Duplicate variant ${line.variant.sku}; combine quantities on one line.`);
        return;
      }
      seen.add(line.variant.id);
      const qErr = validateQuantityString(line.quantity);
      if (qErr) {
        setLineError(`${line.variant.sku}: ${qErr}`);
        return;
      }
      payloadItems.push({
        variantId: line.variant.id,
        quantity: line.quantity.trim(),
      });
    }

    setLineError(null);
    setCreating(true);
    setCreateError(null);
    try {
      await apiFetch<ReservationShape>(`/api/v1/stores/${storeId}/reservations`, {
        method: "POST",
        body: JSON.stringify({
          externalOrderId: externalOrderId.trim(),
          items: payloadItems,
        }),
      });
      toast.add({ type: "success", title: "Reservation created" });
      setCreateOpen(false);
      setCursorStack([null]);
      await load();
    } catch (err) {
      setCreateError(err);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {!fixedStoreId ? (
        <PageHeader
          title="Reservations"
          description="Order-bound atomic stock reservations, partial fulfillments, and cancellations."
          breadcrumbs={[
            { label: "Dashboard", href: "/" },
            { label: "Reservations" },
          ]}
          actions={
            canWrite ? (
              <Button size="sm" onClick={openCreate}>
                <IconPlus data-icon="inline-start" />
                New reservation
              </Button>
            ) : null
          }
        />
      ) : canWrite ? (
        <div className="flex justify-end">
          <Button size="sm" onClick={openCreate}>
            <IconPlus data-icon="inline-start" />
            New reservation
          </Button>
        </div>
      ) : null}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setOrderFilter(orderInput.trim());
          setCursorStack([null]);
        }}
        className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        {!fixedStoreId ? (
          <Select
            value={storeId}
            onValueChange={(v) => {
              if (v) {
                setSelectedStoreId(v);
                setCursorStack([null]);
              }
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Select store" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {stores.map((s) => (
                  <SelectItem key={s.storeId} value={s.storeId}>
                    {s.storeName}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : null}

        <Select
          value={statusFilter}
          onValueChange={(v) => {
            if (v) {
              setStatusFilter(v);
              setCursorStack([null]);
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">All statuses</SelectItem>
              <SelectItem value="ACTIVE">ACTIVE</SelectItem>
              <SelectItem value="PARTIALLY_FULFILLED">
                PARTIALLY_FULFILLED
              </SelectItem>
              <SelectItem value="FULFILLED">FULFILLED</SelectItem>
              <SelectItem value="CANCELLED">CANCELLED</SelectItem>
              <SelectItem value="EXPIRED">EXPIRED</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        <Input
          placeholder="Exact externalOrderId..."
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

      {!storeId ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No store selected</EmptyTitle>
            <EmptyDescription>
              Select an accessible store above to view reservations.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : loading ? (
        <DataTableSkeleton rows={5} columns={5} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconFileAnalytics />
            </EmptyMedia>
            <EmptyTitle>No reservations found</EmptyTitle>
            <EmptyDescription>
              Create an order-bound reservation or adjust your status filter.
            </EmptyDescription>
          </EmptyHeader>
          {canWrite ? (
            <EmptyContent>
              <Button size="sm" onClick={openCreate}>
                <IconPlus data-icon="inline-start" />
                New reservation
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>External Order ID</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Policy</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>Requested</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Link
                      href={`/reservations/${r.id}?storeId=${encodeURIComponent(r.storeId)}`}
                      className="font-mono text-xs font-semibold hover:underline"
                    >
                      {r.externalOrderId}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={r.status} />
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={r.policyType} />
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {r.items.length}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {r.expiresAt
                      ? `${formatRelativeTime(r.expiresAt)}`
                      : "Manual"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(r.requestedAt)}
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
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Create reservation</DialogTitle>
            <DialogDescription>
              All-or-nothing atomic hold; repeating the same externalOrderId with
              identical items replays idempotently.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="flex flex-col gap-4">
            <ProblemAlert error={createError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="res-order">External Order ID</FieldLabel>
                <Input
                  id="res-order"
                  value={externalOrderId}
                  onChange={(e) => setExternalOrderId(e.target.value)}
                  placeholder="ORD-2026-0001"
                  className="font-mono"
                  required
                />
              </Field>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <FieldLabel>Items</FieldLabel>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={addLine}
                  >
                    <IconPlus data-icon="inline-start" />
                    Add line
                  </Button>
                </div>

                {lines.map((line) => (
                  <div
                    key={line.key}
                    className="grid items-center gap-2 sm:grid-cols-[1fr_150px_auto]"
                  >
                    <VariantPicker
                      value={line.variant?.id ?? null}
                      statusFilter="ACTIVE"
                      onSelect={(v) =>
                        setLines((prev) =>
                          prev.map((item) =>
                            item.key === line.key
                              ? { ...item, variant: v }
                              : item,
                          ),
                        )
                      }
                    />
                    <QuantityInput
                      value={line.quantity}
                      onChange={(qty) =>
                        setLines((prev) =>
                          prev.map((item) =>
                            item.key === line.key
                              ? { ...item, quantity: qty }
                              : item,
                          ),
                        )
                      }
                      unitCode={line.variant?.baseUnitCode}
                    />
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={lines.length === 1}
                      onClick={() => removeLine(line.key)}
                      aria-label="Remove item"
                    >
                      <IconTrash />
                    </Button>
                  </div>
                ))}
                {lineError ? <FieldError>{lineError}</FieldError> : null}
              </div>
            </FieldGroup>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? <Spinner data-icon="inline-start" /> : null}
                Reserve stock
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
