"use client";

import * as React from "react";
import Link from "next/link";
import { IconCheck, IconX } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { QuantityInput, validateQuantityString } from "@/components/shared/quantity-input";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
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
import { apiFetch } from "@/lib/api-client";
import { formatDateTime, formatQuantityDisplay } from "@/lib/format";
import type { ReservationShape } from "@/modules/reservations/schemas";

interface StoreWarehouseGrant {
  warehouseId: string;
  isDefault: boolean;
  warehouse: {
    id: string;
    name: string;
    code: string;
    status: string;
  };
}

export function ReservationDetailView({
  reservationId,
  initialStoreId,
}: {
  reservationId: string;
  initialStoreId?: string;
}) {
  const { activeStoreId, canWriteStore } = useSession();
  const storeId = initialStoreId ?? activeStoreId ?? "";

  const [reservation, setReservation] = React.useState<ReservationShape | null>(
    null,
  );
  const [warehouses, setWarehouses] = React.useState<StoreWarehouseGrant[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  // Fulfill dialog
  const [fulfillOpen, setFulfillOpen] = React.useState(false);
  const [extRef, setExtRef] = React.useState("");
  const [warehouseId, setWarehouseId] = React.useState("NONE");
  const [qtyInputs, setQtyInputs] = React.useState<Record<string, string>>({});
  const [fulfillValidation, setFulfillValidation] = React.useState<
    string | null
  >(null);
  const [fulfilling, setFulfilling] = React.useState(false);
  const [fulfillError, setFulfillError] = React.useState<unknown>(null);

  // Cancel dialog
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [cancelReason, setCancelReason] = React.useState("");
  const [cancelNote, setCancelNote] = React.useState("");
  const [cancelling, setCancelling] = React.useState(false);
  const [cancelError, setCancelError] = React.useState<unknown>(null);

  const load = React.useCallback(async () => {
    if (!storeId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [res, whRes] = await Promise.all([
        apiFetch<ReservationShape>(
          `/api/v1/stores/${storeId}/reservations/${reservationId}`,
        ),
        apiFetch<{ data: StoreWarehouseGrant[] }>(
          `/api/v1/stores/${storeId}/warehouses`,
        ),
      ]);
      setReservation(res);
      setWarehouses(whRes.data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [storeId, reservationId]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  if (loading) return <DataTableSkeleton rows={4} columns={5} />;

  if (!reservation) {
    return (
      <div className="flex flex-col gap-4">
        <ProblemAlert error={error} />
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href="/reservations" />}
        >
          Back to reservations
        </Button>
      </div>
    );
  }

  const isOpen =
    reservation.status === "ACTIVE" ||
    reservation.status === "PARTIALLY_FULFILLED";
  const canWrite = isOpen && canWriteStore(reservation.storeId);

  function openFulfill() {
    if (!reservation) return;
    const defaults: Record<string, string> = {};
    for (const item of reservation.items) {
      if (/[1-9]/.test(item.remainingQuantity)) {
        defaults[item.variantId] = item.remainingQuantity;
      }
    }
    const defaultWh = warehouses.find((w) => w.isDefault) ?? warehouses[0];
    setQtyInputs(defaults);
    setExtRef(`SHIP-${Date.now()}`);
    setWarehouseId(defaultWh?.warehouseId ?? "NONE");
    setFulfillValidation(null);
    setFulfillError(null);
    setFulfillOpen(true);
  }

  async function handleFulfill(event: React.FormEvent) {
    event.preventDefault();
    if (!reservation) return;
    const items: Array<{ variantId: string; quantity: string }> = [];
    for (const [variantId, raw] of Object.entries(qtyInputs)) {
      const trimmed = raw.trim();
      if (!trimmed || !/[1-9]/.test(trimmed)) continue;
      const err = validateQuantityString(trimmed);
      if (err) {
        setFulfillValidation(err);
        return;
      }
      items.push({ variantId, quantity: trimmed });
    }
    if (items.length === 0) {
      setFulfillValidation("Enter at least one positive quantity to fulfill.");
      return;
    }
    setFulfillValidation(null);
    setFulfilling(true);
    setFulfillError(null);
    try {
      await apiFetch(
        `/api/v1/stores/${reservation.storeId}/reservations/${reservation.id}/fulfill`,
        {
          method: "POST",
          body: JSON.stringify({
            externalReference: extRef.trim(),
            warehouseId: warehouseId === "NONE" ? undefined : warehouseId,
            items,
          }),
        },
      );
      toast.add({ type: "success", title: "Reservation fulfilled" });
      setFulfillOpen(false);
      await load();
    } catch (err) {
      setFulfillError(err);
    } finally {
      setFulfilling(false);
    }
  }

  async function handleCancel(event: React.FormEvent) {
    event.preventDefault();
    if (!reservation) return;
    setCancelling(true);
    setCancelError(null);
    try {
      await apiFetch(
        `/api/v1/stores/${reservation.storeId}/reservations/${reservation.id}/cancel`,
        {
          method: "POST",
          body: JSON.stringify({
            reasonCode: cancelReason.trim() || undefined,
            note: cancelNote.trim() || undefined,
          }),
        },
      );
      toast.add({ type: "success", title: "Reservation cancelled" });
      setCancelOpen(false);
      await load();
    } catch (err) {
      setCancelError(err);
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`Order ${reservation.externalOrderId}`}
        description={`Reservation ${reservation.id}`}
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Reservations", href: "/reservations" },
          { label: reservation.externalOrderId },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={reservation.status} />
            <StatusBadge status={reservation.policyType} />
            {canWrite ? (
              <>
                <Button size="sm" onClick={openFulfill}>
                  <IconCheck data-icon="inline-start" />
                  Fulfill
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => {
                    setCancelReason("");
                    setCancelNote("");
                    setCancelError(null);
                    setCancelOpen(true);
                  }}
                >
                  <IconX data-icon="inline-start" />
                  Cancel
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardDescription>Requested At</CardDescription>
            <CardTitle className="text-sm">
              {formatDateTime(reservation.requestedAt)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Expires At</CardDescription>
            <CardTitle className="text-sm">
              {reservation.expiresAt
                ? formatDateTime(reservation.expiresAt)
                : "Manual (no expiry)"}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Store ID</CardDescription>
            <CardTitle className="font-mono text-xs">
              {reservation.storeId}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Reserved Line Items</CardTitle>
          <CardDescription>
            Physical stock is deducted via FULFILLMENT movements when fulfilled.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Variant ID</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Requested</TableHead>
                <TableHead className="text-right">Fulfilled</TableHead>
                <TableHead className="text-right">Released</TableHead>
                <TableHead className="text-right">Remaining</TableHead>
                <TableHead className="w-36">Progress</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reservation.items.map((item) => {
                const req = Number.parseFloat(item.requestedQuantity) || 1;
                const done =
                  (Number.parseFloat(item.fulfilledQuantity) || 0) +
                  (Number.parseFloat(item.releasedQuantity) || 0);
                const pct = Math.min(100, Math.round((done / req) * 100));
                return (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-xs">
                      {item.variantId}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={item.status} />
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatQuantityDisplay(item.requestedQuantity)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatQuantityDisplay(item.fulfilledQuantity)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums text-muted-foreground">
                      {formatQuantityDisplay(item.releasedQuantity)}
                    </TableCell>
                    <TableCell className="text-right font-mono font-semibold tabular-nums">
                      {formatQuantityDisplay(item.remainingQuantity)}
                    </TableCell>
                    <TableCell>
                      <Progress value={pct} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={fulfillOpen} onOpenChange={setFulfillOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Fulfill reservation</DialogTitle>
            <DialogDescription>
              Supports partial or full fulfillment; externalReference is
              idempotent per store.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleFulfill} className="flex flex-col gap-4">
            <ProblemAlert error={fulfillError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="ful-ref">External Reference</FieldLabel>
                <Input
                  id="ful-ref"
                  value={extRef}
                  onChange={(e) => setExtRef(e.target.value)}
                  className="font-mono"
                  required
                />
              </Field>
              <Field>
                <FieldLabel>
                  Fulfillment warehouse (required for WAREHOUSE variants)
                </FieldLabel>
                <Select
                  value={warehouseId}
                  onValueChange={(v) => v && setWarehouseId(v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="NONE">
                        None (CENTRAL mode only)
                      </SelectItem>
                      {warehouses.map((w) => (
                        <SelectItem key={w.warehouseId} value={w.warehouseId}>
                          {w.warehouse.code} — {w.warehouse.name}
                          {w.isDefault ? " (Default)" : ""}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <div className="flex flex-col gap-2">
                <FieldLabel>Quantities to fulfill</FieldLabel>
                {reservation.items
                  .filter((i) => /[1-9]/.test(i.remainingQuantity))
                  .map((item) => (
                    <div
                      key={item.id}
                      className="grid items-center gap-2 sm:grid-cols-[1fr_160px]"
                    >
                      <div className="flex flex-col">
                        <span className="truncate font-mono text-xs">
                          {item.variantId}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          Remaining: {item.remainingQuantity}
                        </span>
                      </div>
                      <QuantityInput
                        value={qtyInputs[item.variantId] ?? ""}
                        onChange={(val) =>
                          setQtyInputs((prev) => ({
                            ...prev,
                            [item.variantId]: val,
                          }))
                        }
                      />
                    </div>
                  ))}
                {fulfillValidation ? (
                  <FieldError>{fulfillValidation}</FieldError>
                ) : null}
              </div>
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setFulfillOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={fulfilling}>
                {fulfilling ? <Spinner data-icon="inline-start" /> : null}
                Confirm fulfillment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel reservation</DialogTitle>
            <DialogDescription>
              Releases all remaining reserved stock for this order.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCancel} className="flex flex-col gap-4">
            <ProblemAlert error={cancelError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="can-reason">
                  Reason code (optional)
                </FieldLabel>
                <Input
                  id="can-reason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="CUSTOMER_CANCELLED"
                  className="font-mono"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="can-note">Note (optional)</FieldLabel>
                <Textarea
                  id="can-note"
                  rows={2}
                  value={cancelNote}
                  onChange={(e) => setCancelNote(e.target.value)}
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCancelOpen(false)}
              >
                Keep active
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={cancelling}
              >
                {cancelling ? <Spinner data-icon="inline-start" /> : null}
                Cancel reservation
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
