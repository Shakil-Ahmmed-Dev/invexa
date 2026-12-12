"use client";

import * as React from "react";
import Link from "next/link";
import {
  IconBoxSeam,
  IconEdit,
  IconPlus,
  IconRuler,
  IconTrash,
} from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { QuantityInput, validateQuantityString } from "@/components/shared/quantity-input";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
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
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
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
import type { ProductItem } from "./products-manager";

interface VariantItem {
  id: string;
  productId: string;
  sku: string;
  barcode: string | null;
  baseUnitCode: string;
  measurementDimension: "COUNT" | "MASS" | "VOLUME" | "LENGTH";
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

interface ProductDetailData extends ProductItem {
  variants: VariantItem[];
}

interface UnitItem {
  code: string;
  name: string;
  dimension: "COUNT" | "MASS" | "VOLUME" | "LENGTH";
}

interface UnitConversionItem {
  id: string;
  variantId: string;
  unitCode: string;
  factorToBase: string;
  createdAt: string;
}

export function ProductDetailView({ productId }: { productId: string }) {
  const { isGlobalAdmin } = useSession();
  const [product, setProduct] = React.useState<ProductDetailData | null>(null);
  const [units, setUnits] = React.useState<UnitItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  // Edit product modal
  const [editOpen, setEditOpen] = React.useState(false);
  const [editSaving, setEditSaving] = React.useState(false);
  const [editError, setEditError] = React.useState<unknown>(null);
  const [editName, setEditName] = React.useState("");
  const [editSlug, setEditSlug] = React.useState("");
  const [editStatus, setEditStatus] = React.useState<"DRAFT" | "ACTIVE" | "ARCHIVED">("ACTIVE");
  const [editImageUrl, setEditImageUrl] = React.useState("");
  const [editDesc, setEditDesc] = React.useState("");

  // Variant create/edit modal
  const [variantModalOpen, setVariantModalOpen] = React.useState(false);
  const [editingVariant, setEditingVariant] = React.useState<VariantItem | null>(null);
  const [variantSaving, setVariantSaving] = React.useState(false);
  const [variantError, setVariantError] = React.useState<unknown>(null);
  const [vSku, setVSku] = React.useState("");
  const [vBarcode, setVBarcode] = React.useState("");
  const [vBaseUnit, setVBaseUnit] = React.useState("");
  const [vStatus, setVStatus] = React.useState<"DRAFT" | "ACTIVE" | "ARCHIVED">("ACTIVE");

  // Unit conversions sheet
  const [convVariant, setConvVariant] = React.useState<VariantItem | null>(null);
  const [conversions, setConversions] = React.useState<UnitConversionItem[]>([]);
  const [convLoading, setConvLoading] = React.useState(false);
  const [convError, setConvError] = React.useState<unknown>(null);
  const [convUnitCode, setConvUnitCode] = React.useState("");
  const [convFactor, setConvFactor] = React.useState("");
  const [convFactorError, setConvFactorError] = React.useState<string | null>(null);
  const [convSaving, setConvSaving] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const p = await apiFetch<ProductDetailData>(`/api/v1/products/${productId}`);
      setProduct(p);
      const uRes = await apiFetch<{ data: UnitItem[] }>(
        `/api/v1/units${buildQueryString({ dimension: p.measurementDimension })}`,
      );
      setUnits(uRes.data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [productId]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  function openEditProduct() {
    if (!product) return;
    setEditName(product.name);
    setEditSlug(product.slug);
    setEditStatus(product.status);
    setEditImageUrl(product.imageUrl ?? "");
    setEditDesc(product.description ?? "");
    setEditError(null);
    setEditOpen(true);
  }

  async function handleSaveProduct(event: React.FormEvent) {
    event.preventDefault();
    setEditSaving(true);
    setEditError(null);
    try {
      await apiFetch<ProductItem>(`/api/v1/products/${productId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editName.trim(),
          slug: editSlug.trim(),
          status: editStatus,
          imageUrl: editImageUrl.trim() || null,
          description: editDesc.trim() || null,
        }),
      });
      toast.add({ type: "success", title: "Product updated" });
      setEditOpen(false);
      await load();
    } catch (err) {
      setEditError(err);
    } finally {
      setEditSaving(false);
    }
  }

  function openCreateVariant() {
    setEditingVariant(null);
    setVSku("");
    setVBarcode("");
    setVBaseUnit(units[0]?.code ?? "");
    setVStatus("ACTIVE");
    setVariantError(null);
    setVariantModalOpen(true);
  }

  function openEditVariant(variant: VariantItem) {
    setEditingVariant(variant);
    setVSku(variant.sku);
    setVBarcode(variant.barcode ?? "");
    setVBaseUnit(variant.baseUnitCode);
    setVStatus(variant.status);
    setVariantError(null);
    setVariantModalOpen(true);
  }

  async function handleSaveVariant(event: React.FormEvent) {
    event.preventDefault();
    setVariantSaving(true);
    setVariantError(null);
    try {
      if (editingVariant) {
        await apiFetch<VariantItem>(`/api/v1/variants/${editingVariant.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            sku: vSku.trim(),
            barcode: vBarcode.trim() || null,
            status: vStatus,
          }),
        });
        toast.add({ type: "success", title: "Variant updated" });
      } else {
        await apiFetch<VariantItem>(`/api/v1/products/${productId}/variants`, {
          method: "POST",
          body: JSON.stringify({
            sku: vSku.trim(),
            barcode: vBarcode.trim() || null,
            baseUnitCode: vBaseUnit,
          }),
        });
        toast.add({ type: "success", title: "Variant created" });
      }
      setVariantModalOpen(false);
      await load();
    } catch (err) {
      setVariantError(err);
    } finally {
      setVariantSaving(false);
    }
  }

  async function openConversions(variant: VariantItem) {
    setConvVariant(variant);
    setConvError(null);
    setConvFactorError(null);
    setConvFactor("");
    const nonBaseUnits = units.filter((u) => u.code !== variant.baseUnitCode);
    setConvUnitCode(nonBaseUnits[0]?.code ?? "");
    setConvLoading(true);
    try {
      const res = await apiFetch<{ data: UnitConversionItem[] }>(
        `/api/v1/variants/${variant.id}/unit-conversions`,
      );
      setConversions(res.data);
    } catch (err) {
      setConvError(err);
    } finally {
      setConvLoading(false);
    }
  }

  async function handleSaveConversion(event: React.FormEvent) {
    event.preventDefault();
    if (!convVariant) return;
    const msg = validateQuantityString(convFactor);
    if (msg) {
      setConvFactorError(msg);
      return;
    }
    setConvFactorError(null);
    setConvSaving(true);
    setConvError(null);
    try {
      await apiFetch<UnitConversionItem>(
        `/api/v1/variants/${convVariant.id}/unit-conversions`,
        {
          method: "POST",
          body: JSON.stringify({
            unitCode: convUnitCode,
            factorToBase: convFactor.trim(),
          }),
        },
      );
      toast.add({ type: "success", title: "Conversion saved" });
      setConvFactor("");
      const res = await apiFetch<{ data: UnitConversionItem[] }>(
        `/api/v1/variants/${convVariant.id}/unit-conversions`,
      );
      setConversions(res.data);
    } catch (err) {
      setConvError(err);
    } finally {
      setConvSaving(false);
    }
  }

  async function handleDeleteConversion(unitCode: string) {
    if (!convVariant) return;
    setConvError(null);
    try {
      await apiFetch<void>(
        `/api/v1/variants/${convVariant.id}/unit-conversions/${encodeURIComponent(unitCode)}`,
        { method: "DELETE" },
      );
      toast.add({ type: "success", title: `Removed ${unitCode} conversion` });
      setConversions((prev) => prev.filter((c) => c.unitCode !== unitCode));
    } catch (err) {
      setConvError(err);
    }
  }

  if (loading) return <DataTableSkeleton rows={5} columns={5} />;

  if (!product) {
    return (
      <div className="flex flex-col gap-4">
        <ProblemAlert error={error} />
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href="/catalog/products" />}
        >
          Back to products
        </Button>
      </div>
    );
  }

  const nonBaseUnits = convVariant
    ? units.filter((u) => u.code !== convVariant.baseUnitCode)
    : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={product.name}
        description={product.description ?? undefined}
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Products", href: "/catalog/products" },
          { label: product.slug },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge status={product.status} />
            <Badge variant="outline" className="font-mono text-xs">
              {product.measurementDimension}
            </Badge>
            {isGlobalAdmin ? (
              <Button size="sm" variant="outline" onClick={openEditProduct}>
                <IconEdit data-icon="inline-start" />
                Edit product
              </Button>
            ) : null}
          </div>
        }
      />

      <ProblemAlert error={error} />

      <div className="grid gap-6 lg:grid-cols-4">
        <Card size="sm" className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Metadata</CardTitle>
            <CardDescription className="font-mono text-xs">
              {product.id}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {product.imageUrl ? (
              <div className="overflow-hidden rounded-lg border bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={product.imageUrl}
                  alt={product.name}
                  className="aspect-square w-full object-cover"
                />
              </div>
            ) : (
              <div className="flex aspect-video items-center justify-center rounded-lg border bg-muted/40 text-xs text-muted-foreground">
                No product image
              </div>
            )}
            <div className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">Slug</span>
              <span className="font-mono">{product.slug}</span>
            </div>
            <div className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">Updated</span>
              <span>{formatDateTime(product.updatedAt)}</span>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle>Variants ({product.variants.length})</CardTitle>
                <CardDescription>
                  Each variant tracks stock in its canonical base unit.
                </CardDescription>
              </div>
              {isGlobalAdmin && product.status !== "ARCHIVED" ? (
                <Button size="sm" onClick={openCreateVariant}>
                  <IconPlus data-icon="inline-start" />
                  Add variant
                </Button>
              ) : null}
            </div>
          </CardHeader>
          <CardContent>
            {product.variants.length === 0 ? (
              <Empty className="border">
                <EmptyHeader>
                  <EmptyTitle>No variants yet</EmptyTitle>
                  <EmptyDescription>
                    Add at least one SKU variant to manage stock and store pricing.
                  </EmptyDescription>
                </EmptyHeader>
                {isGlobalAdmin && product.status !== "ARCHIVED" ? (
                  <EmptyContent>
                    <Button size="sm" onClick={openCreateVariant}>
                      <IconPlus data-icon="inline-start" />
                      Add variant
                    </Button>
                  </EmptyContent>
                ) : null}
              </Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>SKU</TableHead>
                    <TableHead>Barcode</TableHead>
                    <TableHead>Base Unit</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {product.variants.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell className="font-mono text-xs font-medium">
                        {v.sku}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {v.barcode ?? "—"}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-xs">
                          {v.baseUnitCode}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={v.status} />
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            size="xs"
                            variant="outline"
                            nativeButton={false}
                            render={<Link href={`/inventory?q=${encodeURIComponent(v.sku)}`} />}
                          >
                            <IconBoxSeam data-icon="inline-start" />
                            Stock
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => void openConversions(v)}
                          >
                            <IconRuler data-icon="inline-start" />
                            Units
                          </Button>
                          {isGlobalAdmin ? (
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => openEditVariant(v)}
                            >
                              Edit
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit product</DialogTitle>
            <DialogDescription>
              Measurement dimension ({product.measurementDimension}) is immutable.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveProduct} className="flex flex-col gap-4">
            <ProblemAlert error={editError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="ep-name">Name</FieldLabel>
                <Input
                  id="ep-name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="ep-slug">Slug</FieldLabel>
                <Input
                  id="ep-slug"
                  value={editSlug}
                  onChange={(e) => setEditSlug(e.target.value)}
                  className="font-mono"
                  required
                />
              </Field>
              <Field>
                <FieldLabel>Status</FieldLabel>
                <Select
                  value={editStatus}
                  onValueChange={(v) =>
                    v && setEditStatus(v as "DRAFT" | "ACTIVE" | "ARCHIVED")
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="DRAFT">DRAFT</SelectItem>
                      <SelectItem value="ACTIVE">ACTIVE</SelectItem>
                      <SelectItem value="ARCHIVED">ARCHIVED</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="ep-img">Image URL</FieldLabel>
                <Input
                  id="ep-img"
                  value={editImageUrl}
                  onChange={(e) => setEditImageUrl(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="ep-desc">Description</FieldLabel>
                <Textarea
                  id="ep-desc"
                  rows={3}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={editSaving}>
                {editSaving ? <Spinner data-icon="inline-start" /> : null}
                Save changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={variantModalOpen} onOpenChange={setVariantModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingVariant ? `Edit variant ${editingVariant.sku}` : "Add variant"}
            </DialogTitle>
            <DialogDescription>
              Base unit must measure {product.measurementDimension}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveVariant} className="flex flex-col gap-4">
            <ProblemAlert error={variantError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="v-sku">SKU</FieldLabel>
                <Input
                  id="v-sku"
                  value={vSku}
                  onChange={(e) => setVSku(e.target.value)}
                  className="font-mono"
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="v-barcode">Barcode (optional)</FieldLabel>
                <Input
                  id="v-barcode"
                  value={vBarcode}
                  onChange={(e) => setVBarcode(e.target.value)}
                  className="font-mono"
                />
              </Field>
              {!editingVariant ? (
                <Field>
                  <FieldLabel>Base unit</FieldLabel>
                  <Select
                    value={vBaseUnit}
                    onValueChange={(v) => v && setVBaseUnit(v)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select base unit" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {units.map((u) => (
                          <SelectItem key={u.code} value={u.code}>
                            {u.code} — {u.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  {units.length === 0 ? (
                    <FieldDescription>
                      Create a {product.measurementDimension} unit first under Catalog → Units.
                    </FieldDescription>
                  ) : null}
                </Field>
              ) : (
                <Field>
                  <FieldLabel>Status</FieldLabel>
                  <Select
                    value={vStatus}
                    onValueChange={(v) =>
                      v && setVStatus(v as "DRAFT" | "ACTIVE" | "ARCHIVED")
                    }
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="DRAFT">DRAFT</SelectItem>
                        <SelectItem value="ACTIVE">ACTIVE</SelectItem>
                        <SelectItem value="ARCHIVED">ARCHIVED</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setVariantModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={variantSaving || (!editingVariant && !vBaseUnit)}
              >
                {variantSaving ? <Spinner data-icon="inline-start" /> : null}
                {editingVariant ? "Save variant" : "Create variant"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Sheet
        open={Boolean(convVariant)}
        onOpenChange={(o) => !o && setConvVariant(null)}
      >
        <SheetContent className="overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>
              Unit conversions · {convVariant?.sku}
            </SheetTitle>
            <SheetDescription>
              Base unit {convVariant?.baseUnitCode} has an implicit factor of 1.
            </SheetDescription>
          </SheetHeader>

          <div className="flex flex-col gap-5 px-4 pb-6">
            <ProblemAlert error={convError} />

            {convLoading ? (
              <DataTableSkeleton rows={3} columns={3} />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Unit</TableHead>
                    <TableHead>Factor to {convVariant?.baseUnitCode}</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell className="font-mono text-xs font-medium">
                      {convVariant?.baseUnitCode}
                    </TableCell>
                    <TableCell className="font-mono text-xs tabular-nums">
                      1.000 (implicit base)
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground">
                      Base
                    </TableCell>
                  </TableRow>
                  {conversions.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="font-mono text-xs font-medium">
                        {c.unitCode}
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        {c.factorToBase}
                      </TableCell>
                      <TableCell className="text-right">
                        {isGlobalAdmin ? (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`Remove ${c.unitCode}`}
                            onClick={() => void handleDeleteConversion(c.unitCode)}
                          >
                            <IconTrash />
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}

            {isGlobalAdmin && convVariant ? (
              <form
                onSubmit={handleSaveConversion}
                className="flex flex-col gap-4 rounded-lg border p-4"
              >
                <span className="text-sm font-medium">
                  Add or replace conversion
                </span>
                {nonBaseUnits.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No other units exist in the {product.measurementDimension}{" "}
                    dimension. Add another unit under Catalog → Units first.
                  </p>
                ) : (
                  <FieldGroup>
                    <Field>
                      <FieldLabel>Unit code</FieldLabel>
                      <Select
                        value={convUnitCode}
                        onValueChange={(v) => v && setConvUnitCode(v)}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {nonBaseUnits.map((u) => (
                              <SelectItem key={u.code} value={u.code}>
                                {u.code} — {u.name}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field data-invalid={Boolean(convFactorError) || undefined}>
                      <FieldLabel htmlFor="conv-factor">
                        Factor to base ({convVariant.baseUnitCode} per 1{" "}
                        {convUnitCode || "unit"})
                      </FieldLabel>
                      <QuantityInput
                        id="conv-factor"
                        value={convFactor}
                        onChange={setConvFactor}
                        unitCode={convVariant.baseUnitCode}
                        invalid={Boolean(convFactorError)}
                      />
                      {convFactorError ? (
                        <FieldError>{convFactorError}</FieldError>
                      ) : null}
                    </Field>
                    <Button type="submit" disabled={convSaving || !convUnitCode}>
                      {convSaving ? <Spinner data-icon="inline-start" /> : null}
                      Save conversion
                    </Button>
                  </FieldGroup>
                )}
              </form>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
