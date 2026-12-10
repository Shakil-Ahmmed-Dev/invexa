"use client";

import * as React from "react";
import Link from "next/link";
import { IconBox, IconPlus, IconSearch } from "@tabler/icons-react";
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
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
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
import { formatDateTime, slugify } from "@/lib/format";

export interface ProductItem {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  categoryId: string | null;
  brandId: string | null;
  measurementDimension: "COUNT" | "MASS" | "VOLUME" | "LENGTH";
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

interface LookupItem {
  id: string;
  name: string;
  status: string;
}

export function ProductsManager() {
  const { isGlobalAdmin } = useSession();

  const [rows, setRows] = React.useState<ProductItem[]>([]);
  const [categories, setCategories] = React.useState<LookupItem[]>([]);
  const [brands, setBrands] = React.useState<LookupItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [searchInput, setSearchInput] = React.useState("");
  const [queryText, setQueryText] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [categoryFilter, setCategoryFilter] = React.useState("ALL");
  const [brandFilter, setBrandFilter] = React.useState("ALL");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<unknown>(null);
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugTouched, setSlugTouched] = React.useState(false);
  const [dimension, setDimension] = React.useState<
    "COUNT" | "MASS" | "VOLUME" | "LENGTH"
  >("COUNT");
  const [initialStatus, setInitialStatus] = React.useState<"DRAFT" | "ACTIVE">(
    "ACTIVE",
  );
  const [categoryId, setCategoryId] = React.useState<string>("NONE");
  const [brandId, setBrandId] = React.useState<string>("NONE");
  const [imageUrl, setImageUrl] = React.useState("");
  const [description, setDescription] = React.useState("");

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  React.useEffect(() => {
    Promise.all([
      apiFetch<{ data: LookupItem[] }>("/api/v1/categories?limit=100"),
      apiFetch<{ data: LookupItem[] }>("/api/v1/brands?limit=100"),
    ])
      .then(([catRes, brandRes]) => {
        setCategories(catRes.data);
        setBrands(brandRes.data);
      })
      .catch(() => {
        // Optional lookup enrichment.
      });
  }, []);

  const loadProducts = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        data: ProductItem[];
        nextCursor: string | null;
      }>(
        `/api/v1/products${buildQueryString({
          limit,
          cursor: currentCursor,
          q: queryText || undefined,
          status: statusFilter === "ALL" ? undefined : statusFilter,
          categoryId: categoryFilter === "ALL" ? undefined : categoryFilter,
          brandId: brandFilter === "ALL" ? undefined : brandFilter,
        })}`,
      );
      setRows(res.data);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [limit, currentCursor, queryText, statusFilter, categoryFilter, brandFilter]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void loadProducts();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadProducts]);

  const categoryMap = React.useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );
  const brandMap = React.useMemo(
    () => new Map(brands.map((b) => [b.id, b.name])),
    [brands],
  );

  function openCreateDialog() {
    setName("");
    setSlug("");
    setSlugTouched(false);
    setDimension("COUNT");
    setInitialStatus("ACTIVE");
    setCategoryId("NONE");
    setBrandId("NONE");
    setImageUrl("");
    setDescription("");
    setCreateError(null);
    setCreateOpen(true);
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      await apiFetch<ProductItem>("/api/v1/products", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim(),
          measurementDimension: dimension,
          status: initialStatus,
          categoryId: categoryId === "NONE" ? null : categoryId,
          brandId: brandId === "NONE" ? null : brandId,
          imageUrl: imageUrl.trim() || null,
          description: description.trim() || null,
        }),
      });
      toast.add({
        type: "success",
        title: "Product created",
        description: `${name.trim()} is ready for variants.`,
      });
      setCreateOpen(false);
      setCursorStack([null]);
      await loadProducts();
    } catch (err) {
      setCreateError(err);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Products"
        description="Global product definitions. Stock, SKUs, and base units live on each product's variants."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Products" },
        ]}
        actions={
          isGlobalAdmin ? (
            <Button size="sm" onClick={openCreateDialog}>
              <IconPlus data-icon="inline-start" />
              New product
            </Button>
          ) : null
        }
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setQueryText(searchInput.trim());
          setCursorStack([null]);
        }}
        className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-5"
      >
        <Input
          placeholder="Search product name..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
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
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Status" />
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

        <Select
          value={categoryFilter}
          onValueChange={(v) => {
            if (v) {
              setCategoryFilter(v);
              setCursorStack([null]);
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">All categories</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Select
          value={brandFilter}
          onValueChange={(v) => {
            if (v) {
              setBrandFilter(v);
              setCursorStack([null]);
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Brand" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">All brands</SelectItem>
              {brands.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Button type="submit" variant="secondary">
          <IconSearch data-icon="inline-start" />
          Search
        </Button>
      </form>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={6} columns={6} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconBox />
            </EmptyMedia>
            <EmptyTitle>No products found</EmptyTitle>
            <EmptyDescription>
              Adjust your filters or create a global product to begin adding
              variants.
            </EmptyDescription>
          </EmptyHeader>
          {isGlobalAdmin ? (
            <EmptyContent>
              <Button size="sm" onClick={openCreateDialog}>
                <IconPlus data-icon="inline-start" />
                New product
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead>Dimension</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Brand</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <Link
                      href={`/catalog/products/${p.id}`}
                      className="flex flex-col hover:underline"
                    >
                      <span className="font-medium">{p.name}</span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {p.slug}
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className="font-mono text-xs">
                      {p.measurementDimension}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm">
                    {p.categoryId ? (categoryMap.get(p.categoryId) ?? "—") : "—"}
                  </TableCell>
                  <TableCell className="text-sm">
                    {p.brandId ? (brandMap.get(p.brandId) ?? "—") : "—"}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={p.status} />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(p.updatedAt)}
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
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create global product</DialogTitle>
            <DialogDescription>
              Products hold shared metadata and measurement dimension; SKUs and
              base units are defined per variant.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="flex flex-col gap-4">
            <ProblemAlert error={createError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="prod-name">Name</FieldLabel>
                <Input
                  id="prod-name"
                  value={name}
                  onChange={(e) => {
                    const next = e.target.value;
                    setName(next);
                    if (!slugTouched) setSlug(slugify(next));
                  }}
                  required
                  disabled={creating}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="prod-slug">Slug</FieldLabel>
                <Input
                  id="prod-slug"
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value);
                  }}
                  className="font-mono"
                  required
                  disabled={creating}
                />
                <FieldDescription>
                  Lowercase letters, digits, and single hyphens.
                </FieldDescription>
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Measurement dimension</FieldLabel>
                  <Select
                    value={dimension}
                    onValueChange={(v) => {
                      if (v)
                        setDimension(
                          v as "COUNT" | "MASS" | "VOLUME" | "LENGTH",
                        );
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="COUNT">COUNT</SelectItem>
                        <SelectItem value="MASS">MASS</SelectItem>
                        <SelectItem value="VOLUME">VOLUME</SelectItem>
                        <SelectItem value="LENGTH">LENGTH</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>Initial status</FieldLabel>
                  <Select
                    value={initialStatus}
                    onValueChange={(v) => {
                      if (v) setInitialStatus(v as "DRAFT" | "ACTIVE");
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="ACTIVE">ACTIVE</SelectItem>
                        <SelectItem value="DRAFT">DRAFT</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Category</FieldLabel>
                  <Select
                    value={categoryId}
                    onValueChange={(v) => v && setCategoryId(v)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="None" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="NONE">None</SelectItem>
                        {categories.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>Brand</FieldLabel>
                  <Select
                    value={brandId}
                    onValueChange={(v) => v && setBrandId(v)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="None" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="NONE">None</SelectItem>
                        {brands.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>

              <Field>
                <FieldLabel htmlFor="prod-image">Image URL (optional)</FieldLabel>
                <Input
                  id="prod-image"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="https://..."
                  disabled={creating}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="prod-desc">Description (optional)</FieldLabel>
                <Textarea
                  id="prod-desc"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={creating}
                />
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                disabled={creating}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? <Spinner data-icon="inline-start" /> : null}
                Create product
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
