"use client";

import * as React from "react";
import { IconPlus, IconRuler } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { toast } from "@/components/ui/toast";
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";

interface UnitDto {
  code: string;
  name: string;
  dimension: "COUNT" | "MASS" | "VOLUME" | "LENGTH";
  createdAt: string;
}

export function UnitsManager() {
  const { isGlobalAdmin } = useSession();
  const [rows, setRows] = React.useState<UnitDto[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);
  const [dimensionFilter, setDimensionFilter] = React.useState<string>("ALL");

  const [createOpen, setCreateOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);
  const [code, setCode] = React.useState("");
  const [name, setName] = React.useState("");
  const [dimension, setDimension] = React.useState<
    "COUNT" | "MASS" | "VOLUME" | "LENGTH"
  >("COUNT");

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: UnitDto[] }>(
        `/api/v1/units${buildQueryString({
          dimension: dimensionFilter === "ALL" ? undefined : dimensionFilter,
        })}`,
      );
      setRows(res.data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [dimensionFilter]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  function openCreate() {
    setCode("");
    setName("");
    setDimension("COUNT");
    setFormError(null);
    setCreateOpen(true);
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await apiFetch<UnitDto>("/api/v1/units", {
        method: "POST",
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          name: name.trim(),
          dimension,
        }),
      });
      toast.add({ type: "success", title: "Unit created" });
      setCreateOpen(false);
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
        title="Measurement Units"
        description="Canonical units used as variant base units and per-variant conversions."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Units" },
        ]}
        actions={
          isGlobalAdmin ? (
            <Button size="sm" onClick={openCreate}>
              <IconPlus data-icon="inline-start" />
              New unit
            </Button>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup
          multiple={false}
          variant="outline"
          value={[dimensionFilter]}
          onValueChange={(next) => {
            const first = next[0];
            if (first) setDimensionFilter(first);
          }}
        >
          <ToggleGroupItem value="ALL">All</ToggleGroupItem>
          <ToggleGroupItem value="COUNT">COUNT</ToggleGroupItem>
          <ToggleGroupItem value="MASS">MASS</ToggleGroupItem>
          <ToggleGroupItem value="VOLUME">VOLUME</ToggleGroupItem>
          <ToggleGroupItem value="LENGTH">LENGTH</ToggleGroupItem>
        </ToggleGroup>
      </div>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={5} columns={4} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconRuler />
            </EmptyMedia>
            <EmptyTitle>No units defined</EmptyTitle>
            <EmptyDescription>
              Create units like PCS, KG, G, L, or M before creating variants.
            </EmptyDescription>
          </EmptyHeader>
          {isGlobalAdmin ? (
            <EmptyContent>
              <Button size="sm" onClick={openCreate}>
                <IconPlus data-icon="inline-start" />
                New unit
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Dimension</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((u) => (
                <TableRow key={u.code}>
                  <TableCell className="font-mono text-xs font-semibold">
                    {u.code}
                  </TableCell>
                  <TableCell>{u.name}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="font-mono text-xs">
                      {u.dimension}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(u.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create measurement unit</DialogTitle>
            <DialogDescription>
              Unit codes are normalized to uppercase (e.g. PCS, KG, BOX).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="flex flex-col gap-4">
            <ProblemAlert error={formError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="unit-code">Code</FieldLabel>
                <Input
                  id="unit-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="PCS"
                  className="font-mono uppercase"
                  required
                />
                <FieldDescription>
                  Letters, digits, dot, dash, or underscore (max 16).
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="unit-name">Name</FieldLabel>
                <Input
                  id="unit-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Pieces"
                  required
                />
              </Field>
              <Field>
                <FieldLabel>Dimension</FieldLabel>
                <Select
                  value={dimension}
                  onValueChange={(v) =>
                    v &&
                    setDimension(v as "COUNT" | "MASS" | "VOLUME" | "LENGTH")
                  }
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
                Create unit
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
