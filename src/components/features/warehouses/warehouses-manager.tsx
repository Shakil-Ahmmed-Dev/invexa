"use client";

import * as React from "react";
import {
  IconArchive,
  IconBuildingWarehouse,
  IconEdit,
  IconPlus,
  IconShieldLock,
} from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { CursorPagination } from "@/components/shared/cursor-pagination";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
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
import { formatDateTime } from "@/lib/format";

interface WarehouseItem {
  id: string;
  name: string;
  code: string;
  status: "ACTIVE" | "ARCHIVED";
  timezone: string;
  createdAt: string;
  updatedAt: string;
}

export function WarehousesManager() {
  const { isGlobalAdmin } = useSession();
  const [rows, setRows] = React.useState<WarehouseItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<WarehouseItem | null>(null);
  const [name, setName] = React.useState("");
  const [code, setCode] = React.useState("");
  const [timezone, setTimezone] = React.useState("Asia/Dhaka");
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);

  const [archiveTarget, setArchiveTarget] =
    React.useState<WarehouseItem | null>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  const load = React.useCallback(async () => {
    if (!isGlobalAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        data: WarehouseItem[];
        nextCursor: string | null;
      }>(
        `/api/v1/warehouses${buildQueryString({
          limit,
          cursor: currentCursor,
          status: statusFilter === "ALL" ? undefined : statusFilter,
        })}`,
      );
      setRows(res.data);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [isGlobalAdmin, limit, currentCursor, statusFilter]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  if (!isGlobalAdmin) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <IconShieldLock />
          </EmptyMedia>
          <EmptyTitle>Administrator access required</EmptyTitle>
          <EmptyDescription>
            Warehouse administration is restricted to OWNER and ADMIN roles.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  function openCreate() {
    setEditing(null);
    setName("");
    setCode("");
    setTimezone("Asia/Dhaka");
    setFormError(null);
    setModalOpen(true);
  }

  function openEdit(w: WarehouseItem) {
    setEditing(w);
    setName(w.name);
    setCode(w.code);
    setTimezone(w.timezone);
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        name: name.trim(),
        code: code.trim().toUpperCase(),
        timezone: timezone.trim(),
      };
      if (editing) {
        await apiFetch(`/api/v1/warehouses/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        toast.add({ type: "success", title: "Warehouse updated" });
      } else {
        await apiFetch("/api/v1/warehouses", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        toast.add({ type: "success", title: "Warehouse created" });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Warehouses"
        description="Physical stock locations used by WAREHOUSE-tracked variants and store fulfillment grants."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Warehouses" },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <Select
              value={statusFilter}
              onValueChange={(v) => {
                if (v) {
                  setStatusFilter(v);
                  setCursorStack([null]);
                }
              }}
            >
              <SelectTrigger size="sm" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ALL">All statuses</SelectItem>
                  <SelectItem value="ACTIVE">ACTIVE</SelectItem>
                  <SelectItem value="ARCHIVED">ARCHIVED</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <Button size="sm" onClick={openCreate}>
              <IconPlus data-icon="inline-start" />
              New warehouse
            </Button>
          </div>
        }
      />

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={5} columns={5} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconBuildingWarehouse />
            </EmptyMedia>
            <EmptyTitle>No warehouses yet</EmptyTitle>
            <EmptyDescription>
              Create a warehouse to track per-location stock or grant fulfillment
              access to stores.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" onClick={openCreate}>
              <IconPlus data-icon="inline-start" />
              New warehouse
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Code</TableHead>
                <TableHead>Timezone</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((w) => (
                <TableRow key={w.id}>
                  <TableCell className="font-medium">{w.name}</TableCell>
                  <TableCell className="font-mono text-xs">{w.code}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {w.timezone}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={w.status} />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(w.updatedAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1.5">
                      {w.status === "ACTIVE" ? (
                        <>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => openEdit(w)}
                          >
                            <IconEdit data-icon="inline-start" />
                            Edit
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => setArchiveTarget(w)}
                          >
                            <IconArchive data-icon="inline-start" />
                            Archive
                          </Button>
                        </>
                      ) : null}
                    </div>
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

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit ${editing.code}` : "Create warehouse"}
            </DialogTitle>
            <DialogDescription>
              Warehouse codes are uppercased and globally unique.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="flex flex-col gap-4">
            <ProblemAlert error={formError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="wh-name">Name</FieldLabel>
                <Input
                  id="wh-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="wh-code">Code</FieldLabel>
                <Input
                  id="wh-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="DHK-MAIN"
                  className="font-mono uppercase"
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="wh-tz">Timezone (IANA)</FieldLabel>
                <Input
                  id="wh-tz"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  required
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setModalOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Save warehouse
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(o) => !o && setArchiveTarget(null)}
        title="Archive warehouse"
        description={`Archiving ${archiveTarget?.name ?? ""} revokes all active store grants. It is rejected with WAREHOUSE_IN_USE if any variant still holds on-hand stock in this warehouse.`}
        confirmLabel="Archive warehouse"
        destructive
        onConfirm={async () => {
          if (!archiveTarget) return;
          await apiFetch(`/api/v1/warehouses/${archiveTarget.id}`, {
            method: "PATCH",
            body: JSON.stringify({ status: "ARCHIVED" }),
          });
          toast.add({ type: "success", title: "Warehouse archived" });
          await load();
        }}
      />
    </div>
  );
}
