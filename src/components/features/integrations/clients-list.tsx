"use client";

import * as React from "react";
import Link from "next/link";
import { IconPlugConnected, IconPlus, IconShieldLock } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { CursorPagination } from "@/components/shared/cursor-pagination";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { PageHeader } from "@/components/shared/page-header";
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
import type { IntegrationClientDtoShape } from "@/modules/integrations/schemas";

export function IntegrationClientsList() {
  const { isGlobalAdmin, stores } = useSession();
  const [rows, setRows] = React.useState<IntegrationClientDtoShape[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [storeId, setStoreId] = React.useState("");
  const [name, setName] = React.useState("");
  const [erpKey, setErpKey] = React.useState("grahok");
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  const storeMap = React.useMemo(
    () => new Map(stores.map((s) => [s.storeId, s.storeName])),
    [stores],
  );

  const load = React.useCallback(async () => {
    if (!isGlobalAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        data: IntegrationClientDtoShape[];
        nextCursor: string | null;
      }>(
        `/api/v1/integrations/clients${buildQueryString({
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
            Integration administration is restricted to OWNER and ADMIN roles.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  function openCreate() {
    const activeStores = stores.filter((s) => s.storeStatus === "ACTIVE");
    setStoreId(activeStores[0]?.storeId ?? "");
    setName("");
    setErpKey("grahok");
    setFormError(null);
    setCreateOpen(true);
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await apiFetch("/api/v1/integrations/clients", {
        method: "POST",
        body: JSON.stringify({
          storeId,
          name: name.trim(),
          erpKey: erpKey.trim().toLowerCase(),
        }),
      });
      toast.add({ type: "success", title: "Integration client created" });
      setCreateOpen(false);
      setCursorStack([null]);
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
        title="ERP Integration Clients"
        description="1:1 per-store machine integration clients managing API keys, webhooks, ERP product mappings, and migration imports."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "ERP Clients" },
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
                  <SelectItem value="REVOKED">REVOKED</SelectItem>
                  <SelectItem value="ARCHIVED">ARCHIVED</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <Button size="sm" onClick={openCreate}>
              <IconPlus data-icon="inline-start" />
              New client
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
              <IconPlugConnected />
            </EmptyMedia>
            <EmptyTitle>No integration clients yet</EmptyTitle>
            <EmptyDescription>
              Create a client for a store to issue API keys, configure webhooks,
              and import ERP products.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" onClick={openCreate}>
              <IconPlus data-icon="inline-start" />
              New client
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Client</TableHead>
                <TableHead>Store</TableHead>
                <TableHead>ERP Adapter</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link
                      href={`/integrations/${c.id}`}
                      className="font-medium hover:underline"
                    >
                      {c.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-sm">
                    {storeMap.get(c.storeId) ?? c.storeId}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className="font-mono text-xs">
                      {c.erpKey}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={c.status} />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(c.updatedAt)}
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
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create integration client</DialogTitle>
            <DialogDescription>
              Each active store can have at most one integration client.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="flex flex-col gap-4">
            <ProblemAlert error={formError} />
            <FieldGroup>
              <Field>
                <FieldLabel>Store</FieldLabel>
                <Select
                  value={storeId}
                  onValueChange={(v) => v && setStoreId(v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select active store" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {stores
                        .filter((s) => s.storeStatus === "ACTIVE")
                        .map((s) => (
                          <SelectItem key={s.storeId} value={s.storeId}>
                            {s.storeName} ({s.storeSlug})
                          </SelectItem>
                        ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="ic-name">Client name</FieldLabel>
                <Input
                  id="ic-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Grahok Production"
                  required
                />
              </Field>
              <Field>
                <FieldLabel>ERP adapter key</FieldLabel>
                <Select
                  value={erpKey}
                  onValueChange={(v) => v && setErpKey(v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="grahok">grahok</SelectItem>
                      <SelectItem value="pustidhara">pustidhara</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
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
              <Button type="submit" disabled={saving || !storeId}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Create client
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
