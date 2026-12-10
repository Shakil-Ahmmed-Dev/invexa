"use client";

import * as React from "react";
import { IconEdit, IconPlus, IconSearch, IconTrash, IconUpload } from "@tabler/icons-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { CursorPagination } from "@/components/shared/cursor-pagination";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { ProblemAlert } from "@/components/shared/problem-alert";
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
  EmptyDescription,
  EmptyHeader,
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
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { ErpProductMappingDtoShape, MappingStatus } from "@/modules/erp/schemas";

export function ClientMappingsTab({ clientId }: { clientId: string }) {
  const [rows, setRows] = React.useState<ErpProductMappingDtoShape[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [extFilterInput, setExtFilterInput] = React.useState("");
  const [extFilter, setExtFilter] = React.useState("");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  // Create / edit modal
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] =
    React.useState<ErpProductMappingDtoShape | null>(null);
  const [externalProductId, setExternalProductId] = React.useState("");
  const [pickedVariant, setPickedVariant] =
    React.useState<VariantPickerItem | null>(null);
  const [variantIdManual, setVariantIdManual] = React.useState<string | null>(
    null,
  );
  const [externalSku, setExternalSku] = React.useState("");
  const [barcode, setBarcode] = React.useState("");
  const [status, setStatus] = React.useState<MappingStatus>("ACTIVE");
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);

  // Bulk upsert modal
  const [bulkOpen, setBulkOpen] = React.useState(false);
  const [bulkJson, setBulkJson] = React.useState(
    '[\n  {\n    "externalProductId": "67123abc...",\n    "variantId": "00000000-0000-0000-0000-000000000000",\n    "mappingSource": "MANUAL",\n    "status": "ACTIVE"\n  }\n]',
  );
  const [bulkSaving, setBulkSaving] = React.useState(false);
  const [bulkError, setBulkError] = React.useState<unknown>(null);

  const [archiveTarget, setArchiveTarget] =
    React.useState<ErpProductMappingDtoShape | null>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        data: ErpProductMappingDtoShape[];
        nextCursor: string | null;
      }>(
        `/api/v1/integrations/clients/${clientId}/mappings${buildQueryString({
          limit,
          cursor: currentCursor,
          status: statusFilter === "ALL" ? undefined : statusFilter,
          externalProductId: extFilter || undefined,
        })}`,
      );
      setRows(res.data);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [clientId, limit, currentCursor, statusFilter, extFilter]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  function openCreate() {
    setEditing(null);
    setExternalProductId("");
    setPickedVariant(null);
    setVariantIdManual(null);
    setExternalSku("");
    setBarcode("");
    setStatus("ACTIVE");
    setFormError(null);
    setModalOpen(true);
  }

  function openEdit(m: ErpProductMappingDtoShape) {
    setEditing(m);
    setExternalProductId(m.externalProductId);
    setPickedVariant(null);
    setVariantIdManual(m.variantId);
    setExternalSku(m.externalSku ?? "");
    setBarcode(m.barcode ?? "");
    setStatus(m.status);
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    const vid = pickedVariant?.id ?? variantIdManual;
    if (!vid) return;
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await apiFetch(
          `/api/v1/integrations/clients/${clientId}/mappings/${editing.id}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              variantId: vid,
              externalSku: externalSku.trim() || null,
              barcode: barcode.trim() || null,
              status,
            }),
          },
        );
        toast.add({ type: "success", title: "Mapping updated" });
      } else {
        await apiFetch(`/api/v1/integrations/clients/${clientId}/mappings`, {
          method: "POST",
          body: JSON.stringify({
            externalProductId: externalProductId.trim(),
            variantId: vid,
            externalSku: externalSku.trim() || null,
            barcode: barcode.trim() || null,
            status,
          }),
        });
        toast.add({ type: "success", title: "Mapping created" });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleBulkUpsert(event: React.FormEvent) {
    event.preventDefault();
    setBulkSaving(true);
    setBulkError(null);
    try {
      const parsed = JSON.parse(bulkJson) as unknown;
      const items = Array.isArray(parsed)
        ? parsed
        : (parsed as { items?: unknown }).items;
      const res = await apiFetch<{ created: number; updated: number }>(
        `/api/v1/integrations/clients/${clientId}/mappings`,
        {
          method: "PUT",
          body: JSON.stringify({ items }),
        },
      );
      toast.add({
        type: "success",
        title: "Bulk upsert complete",
        description: `Created ${res.created}, updated ${res.updated}.`,
      });
      setBulkOpen(false);
      await load();
    } catch (err) {
      setBulkError(err);
    } finally {
      setBulkSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setExtFilter(extFilterInput.trim());
            setCursorStack([null]);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <Input
            placeholder="Exact externalProductId..."
            value={extFilterInput}
            onChange={(e) => setExtFilterInput(e.target.value)}
            className="w-56 font-mono"
          />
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
                <SelectItem value="IGNORED">IGNORED</SelectItem>
                <SelectItem value="ARCHIVED">ARCHIVED</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <Button type="submit" size="sm" variant="secondary">
            <IconSearch data-icon="inline-start" />
            Filter
          </Button>
        </form>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setBulkError(null);
              setBulkOpen(true);
            }}
          >
            <IconUpload data-icon="inline-start" />
            Bulk upsert JSON
          </Button>
          <Button size="sm" onClick={openCreate}>
            <IconPlus data-icon="inline-start" />
            Add mapping
          </Button>
        </div>
      </div>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={5} columns={5} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No product mappings</EmptyTitle>
            <EmptyDescription>
              Map external ERP product IDs (e.g. MongoDB ObjectIds) to Invexa
              variants.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>External ID</TableHead>
                <TableHead>Variant ID</TableHead>
                <TableHead>External SKU / Barcode</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="font-mono text-xs font-semibold">
                    {m.externalProductId}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {m.variantId}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {m.externalSku ?? "—"} / {m.barcode ?? "—"}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={m.status} />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(m.updatedAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1.5">
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => openEdit(m)}
                      >
                        <IconEdit data-icon="inline-start" />
                        Edit
                      </Button>
                      {m.status !== "ARCHIVED" ? (
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label="Archive mapping"
                          onClick={() => setArchiveTarget(m)}
                        >
                          <IconTrash />
                        </Button>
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
              {editing ? "Edit product mapping" : "Create product mapping"}
            </DialogTitle>
            <DialogDescription>
              Links an external ERP product record to an Invexa variant.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="flex flex-col gap-4">
            <ProblemAlert error={formError} />
            <FieldGroup>
              {!editing ? (
                <Field>
                  <FieldLabel htmlFor="map-ext">External Product ID</FieldLabel>
                  <Input
                    id="map-ext"
                    value={externalProductId}
                    onChange={(e) => setExternalProductId(e.target.value)}
                    className="font-mono"
                    required
                  />
                </Field>
              ) : null}
              <Field>
                <FieldLabel>Invexa Variant</FieldLabel>
                <VariantPicker
                  value={pickedVariant?.id ?? variantIdManual}
                  onSelect={(v) => {
                    setPickedVariant(v);
                    setVariantIdManual(v?.id ?? null);
                  }}
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="map-sku">External SKU (opt.)</FieldLabel>
                  <Input
                    id="map-sku"
                    value={externalSku}
                    onChange={(e) => setExternalSku(e.target.value)}
                    className="font-mono"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="map-bar">Barcode (opt.)</FieldLabel>
                  <Input
                    id="map-bar"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    className="font-mono"
                  />
                </Field>
              </div>
              <Field>
                <FieldLabel>Status</FieldLabel>
                <Select
                  value={status}
                  onValueChange={(v) => v && setStatus(v as MappingStatus)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="ACTIVE">ACTIVE</SelectItem>
                      <SelectItem value="IGNORED">IGNORED</SelectItem>
                      <SelectItem value="ARCHIVED">ARCHIVED</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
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
              <Button
                type="submit"
                disabled={saving || !(pickedVariant?.id ?? variantIdManual)}
              >
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Save mapping
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Bulk upsert product mappings</DialogTitle>
            <DialogDescription>
              Paste a JSON array of up to 100 mapping items.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleBulkUpsert} className="flex flex-col gap-4">
            <ProblemAlert error={bulkError} />
            <Textarea
              rows={12}
              value={bulkJson}
              onChange={(e) => setBulkJson(e.target.value)}
              className="font-mono text-xs"
              required
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setBulkOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={bulkSaving}>
                {bulkSaving ? <Spinner data-icon="inline-start" /> : null}
                Upsert mappings
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(o) => !o && setArchiveTarget(null)}
        title="Archive mapping"
        description={`Archive mapping for external product ${archiveTarget?.externalProductId ?? ""}?`}
        confirmLabel="Archive"
        destructive
        onConfirm={async () => {
          if (!archiveTarget) return;
          await apiFetch<void>(
            `/api/v1/integrations/clients/${clientId}/mappings/${archiveTarget.id}`,
            { method: "DELETE" },
          );
          toast.add({ type: "success", title: "Mapping archived" });
          await load();
        }}
      />
    </div>
  );
}
