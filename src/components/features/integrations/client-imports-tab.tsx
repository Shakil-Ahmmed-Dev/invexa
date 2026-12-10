"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { IconFileImport, IconPlus } from "@tabler/icons-react";
import { CursorPagination } from "@/components/shared/cursor-pagination";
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
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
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
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { ImportBatchDtoShape } from "@/modules/imports/schemas";

interface WarehouseLookup {
  id: string;
  code: string;
  name: string;
}

export function ClientImportsTab({ clientId }: { clientId: string }) {
  const router = useRouter();
  const [rows, setRows] = React.useState<ImportBatchDtoShape[]>([]);
  const [warehouses, setWarehouses] = React.useState<WarehouseLookup[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [dryRunFilter, setDryRunFilter] = React.useState("ALL");
  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  // Create batch dialog
  const [createOpen, setCreateOpen] = React.useState(false);
  const [dryRun, setDryRun] = React.useState(true);
  const [sourceFilename, setSourceFilename] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [defaultWarehouseId, setDefaultWarehouseId] = React.useState("NONE");
  const [upsertMappings, setUpsertMappings] = React.useState(true);
  const [syncStoreProducts, setSyncStoreProducts] = React.useState(true);
  const [importOpeningStock, setImportOpeningStock] = React.useState(true);
  const [skipExistingOpeningStock, setSkipExistingOpeningStock] =
    React.useState(true);
  const [failOnWarnings, setFailOnWarnings] = React.useState(false);
  const [itemsJson, setItemsJson] = React.useState(
    '[\n  {\n    "rawPayload": {\n      "_id": "67123abc0000000000000001",\n      "name": "Sample Legacy Product",\n      "sellPrice": 250,\n      "purchasePrice": 180,\n      "inStock": 25\n    }\n  }\n]',
  );
  const [saving, setSaving] = React.useState(false);
  const [createError, setCreateError] = React.useState<unknown>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  React.useEffect(() => {
    apiFetch<{ data: WarehouseLookup[] }>("/api/v1/warehouses?status=ACTIVE&limit=100")
      .then((res) => setWarehouses(res.data))
      .catch(() => {});
  }, []);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        data: ImportBatchDtoShape[];
        nextCursor: string | null;
      }>(
        `/api/v1/integrations/clients/${clientId}/imports${buildQueryString({
          limit,
          cursor: currentCursor,
          dryRun:
            dryRunFilter === "ALL"
              ? undefined
              : dryRunFilter === "DRY"
                ? "true"
                : "false",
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
  }, [clientId, limit, currentCursor, dryRunFilter, statusFilter]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  async function handleFileUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setSourceFilename(file.name);
    const text = await file.text();
    try {
      const parsed = JSON.parse(text) as unknown;
      if (Array.isArray(parsed)) {
        const normalized = parsed.map((entry) =>
          entry && typeof entry === "object" && "rawPayload" in entry
            ? entry
            : { rawPayload: entry },
        );
        setItemsJson(JSON.stringify(normalized, null, 2));
      } else {
        setItemsJson(text);
      }
    } catch {
      setItemsJson(text);
    }
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setCreateError(null);
    try {
      const parsed = JSON.parse(itemsJson) as unknown;
      const items = Array.isArray(parsed)
        ? parsed.map((entry) =>
            entry && typeof entry === "object" && "rawPayload" in entry
              ? entry
              : { rawPayload: entry },
          )
        : (parsed as { items?: unknown }).items;

      const created = await apiFetch<ImportBatchDtoShape>(
        `/api/v1/integrations/clients/${clientId}/imports`,
        {
          method: "POST",
          body: JSON.stringify({
            dryRun,
            sourceFilename: sourceFilename.trim() || null,
            notes: notes.trim() || null,
            defaultWarehouseId:
              defaultWarehouseId === "NONE" ? null : defaultWarehouseId,
            options: {
              upsertMappings,
              syncStoreProducts,
              importOpeningStock,
              skipExistingOpeningStock,
              failOnWarnings,
            },
            items,
          }),
        },
      );
      toast.add({
        type: "success",
        title: dryRun ? "Dry-run batch completed" : "Live import batch created",
      });
      setCreateOpen(false);
      router.push(`/integrations/${clientId}/imports/${created.id}`);
    } catch (err) {
      setCreateError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={dryRunFilter}
            onValueChange={(v) => {
              if (v) {
                setDryRunFilter(v);
                setCursorStack([null]);
              }
            }}
          >
            <SelectTrigger size="sm" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="ALL">All modes</SelectItem>
                <SelectItem value="DRY">Dry-run only</SelectItem>
                <SelectItem value="LIVE">Live only</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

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
                <SelectItem value="COMPLETED">COMPLETED</SelectItem>
                <SelectItem value="FAILED">FAILED</SelectItem>
                <SelectItem value="CANCELLED">CANCELLED</SelectItem>
                <SelectItem value="RUNNING">RUNNING</SelectItem>
                <SelectItem value="PENDING">PENDING</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <Button
          size="sm"
          onClick={() => {
            setCreateError(null);
            setCreateOpen(true);
          }}
        >
          <IconPlus data-icon="inline-start" />
          New import batch
        </Button>
      </div>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={5} columns={6} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconFileImport />
            </EmptyMedia>
            <EmptyTitle>No migration batches yet</EmptyTitle>
            <EmptyDescription>
              Run a dry-run batch of up to 500 ERP product payloads to validate
              before posting opening stock.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <IconPlus data-icon="inline-start" />
              New import batch
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Batch</TableHead>
                <TableHead>Mode</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Items (Map/Fail)</TableHead>
                <TableHead className="text-right">Opening Posted</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((b) => (
                <TableRow key={b.id}>
                  <TableCell>
                    <Link
                      href={`/integrations/${clientId}/imports/${b.id}`}
                      className="flex flex-col hover:underline"
                    >
                      <span className="font-mono text-xs font-semibold">
                        {b.sourceFilename ?? b.id.slice(0, 12)}
                      </span>
                      {b.notes ? (
                        <span className="max-w-xs truncate text-xs text-muted-foreground">
                          {b.notes}
                        </span>
                      ) : null}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge variant={b.dryRun ? "outline" : "default"}>
                      {b.dryRun ? "DRY RUN" : "LIVE"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={b.status} />
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums">
                    {b.summary.totalItems} ({b.summary.mappedItems}/
                    {b.summary.failedItems})
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums">
                    {b.summary.openingMovementsPosted}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(b.createdAt)}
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
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Create ERP migration batch</DialogTitle>
            <DialogDescription>
              Supports up to 500 legacy ERP product payloads. Start with Dry-Run
              to review warnings before committing opening stock.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="flex flex-col gap-4">
            <ProblemAlert error={createError} />
            <FieldGroup>
              <div className="flex items-center justify-between rounded-lg border p-3">
                <div className="flex flex-col">
                  <Label htmlFor="imp-dry">Dry-run validation only</Label>
                  <span className="text-xs text-muted-foreground">
                    Recommended before live execution.
                  </span>
                </div>
                <Switch
                  id="imp-dry"
                  checked={dryRun}
                  onCheckedChange={setDryRun}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="imp-file">
                    Upload JSON file (optional)
                  </FieldLabel>
                  <Input
                    id="imp-file"
                    type="file"
                    accept=".json,application/json"
                    onChange={(e) => void handleFileUpload(e)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="imp-fname">Source filename</FieldLabel>
                  <Input
                    id="imp-fname"
                    value={sourceFilename}
                    onChange={(e) => setSourceFilename(e.target.value)}
                    placeholder="products-export.json"
                  />
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Default warehouse (for WAREHOUSE SKUs)</FieldLabel>
                  <Select
                    value={defaultWarehouseId}
                    onValueChange={(v) => v && setDefaultWarehouseId(v)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="NONE">None (CENTRAL only)</SelectItem>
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
                  <FieldLabel htmlFor="imp-notes">Notes (optional)</FieldLabel>
                  <Input
                    id="imp-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </Field>
              </div>

              <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="opt-map" className="text-xs">
                    Upsert mappings
                  </Label>
                  <Switch
                    id="opt-map"
                    checked={upsertMappings}
                    onCheckedChange={setUpsertMappings}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="opt-sp" className="text-xs">
                    Sync store prices
                  </Label>
                  <Switch
                    id="opt-sp"
                    checked={syncStoreProducts}
                    onCheckedChange={setSyncStoreProducts}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="opt-stock" className="text-xs">
                    Post opening stock
                  </Label>
                  <Switch
                    id="opt-stock"
                    checked={importOpeningStock}
                    onCheckedChange={setImportOpeningStock}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="opt-skip" className="text-xs">
                    Skip existing opening stock
                  </Label>
                  <Switch
                    id="opt-skip"
                    checked={skipExistingOpeningStock}
                    onCheckedChange={setSkipExistingOpeningStock}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="opt-warn" className="text-xs">
                    Fail on warnings
                  </Label>
                  <Switch
                    id="opt-warn"
                    checked={failOnWarnings}
                    onCheckedChange={setFailOnWarnings}
                  />
                </div>
              </div>

              <Field>
                <FieldLabel htmlFor="imp-json">Items JSON payload</FieldLabel>
                <Textarea
                  id="imp-json"
                  rows={10}
                  value={itemsJson}
                  onChange={(e) => setItemsJson(e.target.value)}
                  className="font-mono text-xs"
                  required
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
              <Button type="submit" disabled={saving}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                {dryRun ? "Run dry-run batch" : "Run live import"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
