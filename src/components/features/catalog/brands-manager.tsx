"use client";

import * as React from "react";
import { IconEdit, IconPlus, IconTags } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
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
import { formatDateTime, slugify } from "@/lib/format";

interface BrandItem {
  id: string;
  name: string;
  slug: string;
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  createdAt: string;
  updatedAt: string;
}

export function BrandsManager() {
  const { isGlobalAdmin } = useSession();
  const [rows, setRows] = React.useState<BrandItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<BrandItem | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugTouched, setSlugTouched] = React.useState(false);
  const [status, setStatus] = React.useState<"DRAFT" | "ACTIVE" | "ARCHIVED">(
    "ACTIVE",
  );

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: BrandItem[]; nextCursor: string | null }>(
        `/api/v1/brands${buildQueryString({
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
  }, [limit, currentCursor, statusFilter]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  function openCreate() {
    setEditing(null);
    setName("");
    setSlug("");
    setSlugTouched(false);
    setStatus("ACTIVE");
    setFormError(null);
    setModalOpen(true);
  }

  function openEdit(item: BrandItem) {
    setEditing(item);
    setName(item.name);
    setSlug(item.slug);
    setSlugTouched(true);
    setStatus(item.status);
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
        slug: slug.trim(),
        status: editing ? status : status === "ARCHIVED" ? "ACTIVE" : status,
      };
      if (editing) {
        await apiFetch<BrandItem>(`/api/v1/brands/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        toast.add({ type: "success", title: "Brand updated" });
      } else {
        await apiFetch<BrandItem>("/api/v1/brands", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        toast.add({ type: "success", title: "Brand created" });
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
        title="Brands"
        description="Global catalog brands shared across stores."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Brands" },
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
                  <SelectItem value="DRAFT">DRAFT</SelectItem>
                  <SelectItem value="ARCHIVED">ARCHIVED</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            {isGlobalAdmin ? (
              <Button size="sm" onClick={openCreate}>
                <IconPlus data-icon="inline-start" />
                New brand
              </Button>
            ) : null}
          </div>
        }
      />

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={5} columns={4} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconTags />
            </EmptyMedia>
            <EmptyTitle>No brands yet</EmptyTitle>
            <EmptyDescription>
              Create brands to associate with catalog products.
            </EmptyDescription>
          </EmptyHeader>
          {isGlobalAdmin ? (
            <EmptyContent>
              <Button size="sm" onClick={openCreate}>
                <IconPlus data-icon="inline-start" />
                New brand
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Slug</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Updated</TableHead>
                {isGlobalAdmin ? (
                  <TableHead className="text-right">Actions</TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((brand) => (
                <TableRow key={brand.id}>
                  <TableCell className="font-medium">{brand.name}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {brand.slug}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={brand.status} />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(brand.updatedAt)}
                  </TableCell>
                  {isGlobalAdmin ? (
                    <TableCell className="text-right">
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => openEdit(brand)}
                      >
                        <IconEdit data-icon="inline-start" />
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

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit ${editing.name}` : "Create brand"}
            </DialogTitle>
            <DialogDescription>Brand slugs must be unique.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="flex flex-col gap-4">
            <ProblemAlert error={formError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="brand-name">Name</FieldLabel>
                <Input
                  id="brand-name"
                  value={name}
                  onChange={(e) => {
                    const next = e.target.value;
                    setName(next);
                    if (!slugTouched) setSlug(slugify(next));
                  }}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="brand-slug">Slug</FieldLabel>
                <Input
                  id="brand-slug"
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value);
                  }}
                  className="font-mono"
                  required
                />
              </Field>
              <Field>
                <FieldLabel>Status</FieldLabel>
                <Select
                  value={status}
                  onValueChange={(v) =>
                    v && setStatus(v as "DRAFT" | "ACTIVE" | "ARCHIVED")
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="ACTIVE">ACTIVE</SelectItem>
                      <SelectItem value="DRAFT">DRAFT</SelectItem>
                      {editing ? (
                        <SelectItem value="ARCHIVED">ARCHIVED</SelectItem>
                      ) : null}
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
              <Button type="submit" disabled={saving}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Save brand
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
