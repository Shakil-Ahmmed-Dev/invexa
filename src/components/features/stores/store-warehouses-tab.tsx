"use client";

import * as React from "react";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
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
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import { toast } from "@/components/ui/toast";
import { apiFetch, buildQueryString } from "@/lib/api-client";

interface StoreWarehouseGrantItem {
  storeId: string;
  warehouseId: string;
  priority: number;
  isDefault: boolean;
  revokedAt: string | null;
  createdAt: string;
  warehouse: {
    id: string;
    name: string;
    code: string;
    status: "ACTIVE" | "ARCHIVED";
  };
}

interface WarehouseLookup {
  id: string;
  name: string;
  code: string;
  status: "ACTIVE" | "ARCHIVED";
}

export function StoreWarehousesTab({
  storeId,
  isAdmin,
  isArchived,
}: {
  storeId: string;
  isAdmin: boolean;
  isArchived: boolean;
}) {
  const [grants, setGrants] = React.useState<StoreWarehouseGrantItem[]>([]);
  const [warehouses, setWarehouses] = React.useState<WarehouseLookup[]>([]);
  const [includeRevoked, setIncludeRevoked] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [grantOpen, setGrantOpen] = React.useState(false);
  const [warehouseId, setWarehouseId] = React.useState("");
  const [priority, setPriority] = React.useState("0");
  const [isDefault, setIsDefault] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [grantError, setGrantError] = React.useState<unknown>(null);

  const [revokeTarget, setRevokeTarget] =
    React.useState<StoreWarehouseGrantItem | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: StoreWarehouseGrantItem[] }>(
        `/api/v1/stores/${storeId}/warehouses${buildQueryString({
          includeRevoked: includeRevoked ? "true" : undefined,
        })}`,
      );
      setGrants(res.data);
      if (isAdmin) {
        const wRes = await apiFetch<{ data: WarehouseLookup[] }>(
          "/api/v1/warehouses?status=ACTIVE&limit=100",
        );
        setWarehouses(wRes.data);
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [storeId, includeRevoked, isAdmin]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  function openGrantModal(existing?: StoreWarehouseGrantItem) {
    setWarehouseId(existing?.warehouseId ?? warehouses[0]?.id ?? "");
    setPriority(String(existing?.priority ?? 0));
    setIsDefault(existing?.isDefault ?? false);
    setGrantError(null);
    setGrantOpen(true);
  }

  async function handleSaveGrant(event: React.FormEvent) {
    event.preventDefault();
    if (!warehouseId) return;
    setSaving(true);
    setGrantError(null);
    try {
      await apiFetch(
        `/api/v1/stores/${storeId}/warehouses/${warehouseId}`,
        {
          method: "PUT",
          body: JSON.stringify({
            priority: Number.parseInt(priority, 10) || 0,
            isDefault,
          }),
        },
      );
      toast.add({ type: "success", title: "Warehouse grant updated" });
      setGrantOpen(false);
      await load();
    } catch (err) {
      setGrantError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Switch
            id="sw-revoked"
            checked={includeRevoked}
            onCheckedChange={setIncludeRevoked}
          />
          <Label htmlFor="sw-revoked" className="text-sm font-normal">
            Include revoked history
          </Label>
        </div>

        {isAdmin && !isArchived ? (
          <Button size="sm" onClick={() => openGrantModal()}>
            <IconPlus data-icon="inline-start" />
            Grant warehouse
          </Button>
        ) : null}
      </div>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={4} columns={5} />
      ) : grants.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No warehouse grants</EmptyTitle>
            <EmptyDescription>
              Grant at least one active warehouse so fulfillments and returns can
              target warehouse inventory.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Warehouse</TableHead>
                <TableHead>Code</TableHead>
                <TableHead className="text-right">Priority</TableHead>
                <TableHead>Default</TableHead>
                <TableHead>Status</TableHead>
                {isAdmin && !isArchived ? (
                  <TableHead className="text-right">Actions</TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {grants.map((g) => (
                <TableRow key={g.warehouseId}>
                  <TableCell className="font-medium">
                    {g.warehouse.name}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {g.warehouse.code}
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {g.priority}
                  </TableCell>
                  <TableCell>
                    {g.isDefault ? (
                      <Badge variant="default">Default</Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {g.revokedAt ? (
                      <StatusBadge status="REVOKED" />
                    ) : (
                      <StatusBadge status={g.warehouse.status} />
                    )}
                  </TableCell>
                  {isAdmin && !isArchived ? (
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1.5">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => openGrantModal(g)}
                        >
                          {g.revokedAt ? "Re-grant" : "Edit"}
                        </Button>
                        {!g.revokedAt ? (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label="Revoke warehouse access"
                            onClick={() => setRevokeTarget(g)}
                          >
                            <IconTrash />
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={grantOpen} onOpenChange={setGrantOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Grant store warehouse access</DialogTitle>
            <DialogDescription>
              Setting default clears any previous default warehouse for this
              store.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveGrant} className="flex flex-col gap-4">
            <ProblemAlert error={grantError} />
            <FieldGroup>
              <Field>
                <FieldLabel>Warehouse</FieldLabel>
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
                          {w.code} — {w.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="sw-priority">Priority</FieldLabel>
                <Input
                  id="sw-priority"
                  type="number"
                  min={0}
                  max={10000}
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </Field>
              <div className="flex items-center justify-between rounded-lg border p-3">
                <Label htmlFor="sw-default">Set as default warehouse</Label>
                <Switch
                  id="sw-default"
                  checked={isDefault}
                  onCheckedChange={setIsDefault}
                />
              </div>
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setGrantOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !warehouseId}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Save grant
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(o) => !o && setRevokeTarget(null)}
        title="Revoke warehouse access"
        description={`Revoke ${revokeTarget?.warehouse.name ?? "this warehouse"} from this store? Future warehouse fulfillments targeting it will be rejected.`}
        confirmLabel="Revoke access"
        destructive
        onConfirm={async () => {
          if (!revokeTarget) return;
          await apiFetch<void>(
            `/api/v1/stores/${storeId}/warehouses/${revokeTarget.warehouseId}`,
            { method: "DELETE" },
          );
          toast.add({ type: "success", title: "Warehouse grant revoked" });
          await load();
        }}
      />
    </div>
  );
}
