"use client";

import * as React from "react";
import Link from "next/link";
import { IconBuildingStore, IconPlus } from "@tabler/icons-react";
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

interface StoreItem {
  id: string;
  name: string;
  slug: string;
  status: "ACTIVE" | "ARCHIVED";
  role: string;
  createdAt: string;
  updatedAt: string;
}

export function StoresList() {
  const { isGlobalAdmin } = useSession();
  const [rows, setRows] = React.useState<StoreItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugTouched, setSlugTouched] = React.useState(false);
  const [currencyCode, setCurrencyCode] = React.useState("BDT");
  const [timezone, setTimezone] = React.useState("Asia/Dhaka");
  const [policy, setPolicy] = React.useState<"MANUAL" | "AUTOMATIC">("MANUAL");

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: StoreItem[]; nextCursor: string | null }>(
        `/api/v1/stores${buildQueryString({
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
    setName("");
    setSlug("");
    setSlugTouched(false);
    setCurrencyCode("BDT");
    setTimezone("Asia/Dhaka");
    setPolicy("MANUAL");
    setFormError(null);
    setCreateOpen(true);
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await apiFetch("/api/v1/stores", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim(),
          settings: {
            currencyCode: currencyCode.trim().toUpperCase(),
            timezone: timezone.trim(),
            reservationPolicyType: policy,
          },
        }),
      });
      toast.add({ type: "success", title: "Store created" });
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
        title="Stores"
        description="Channel storefronts with independent pricing, reservation policies, and warehouse grants."
        breadcrumbs={[{ label: "Dashboard", href: "/" }, { label: "Stores" }]}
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
            {isGlobalAdmin ? (
              <Button size="sm" onClick={openCreate}>
                <IconPlus data-icon="inline-start" />
                New store
              </Button>
            ) : null}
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
              <IconBuildingStore />
            </EmptyMedia>
            <EmptyTitle>No stores visible</EmptyTitle>
            <EmptyDescription>
              {isGlobalAdmin
                ? "Create your first store to configure currency pricing and ERP integrations."
                : "No stores have been assigned to your account yet."}
            </EmptyDescription>
          </EmptyHeader>
          {isGlobalAdmin ? (
            <EmptyContent>
              <Button size="sm" onClick={openCreate}>
                <IconPlus data-icon="inline-start" />
                New store
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Store</TableHead>
                <TableHead>Slug</TableHead>
                <TableHead>Your Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <Link
                      href={`/stores/${s.id}`}
                      className="font-medium hover:underline"
                    >
                      {s.name}
                    </Link>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {s.slug}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={s.role} />
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={s.status} />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(s.updatedAt)}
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
            <DialogTitle>Create store</DialogTitle>
            <DialogDescription>
              Creates the store and its initial settings atomically.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="flex flex-col gap-4">
            <ProblemAlert error={formError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="st-name">Store name</FieldLabel>
                <Input
                  id="st-name"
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
                <FieldLabel htmlFor="st-slug">Slug</FieldLabel>
                <Input
                  id="st-slug"
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value);
                  }}
                  className="font-mono"
                  required
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="st-curr">Currency</FieldLabel>
                  <Input
                    id="st-curr"
                    maxLength={3}
                    value={currencyCode}
                    onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())}
                    className="font-mono uppercase"
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="st-tz">Timezone</FieldLabel>
                  <Input
                    id="st-tz"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    required
                  />
                </Field>
              </div>
              <Field>
                <FieldLabel>Reservation policy</FieldLabel>
                <Select
                  value={policy}
                  onValueChange={(v) =>
                    v && setPolicy(v as "MANUAL" | "AUTOMATIC")
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="MANUAL">MANUAL</SelectItem>
                      <SelectItem value="AUTOMATIC">AUTOMATIC</SelectItem>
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
              <Button type="submit" disabled={saving}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Create store
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
