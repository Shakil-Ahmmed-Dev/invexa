"use client";

import * as React from "react";
import { IconChecklist, IconSearch, IconX } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { VariantPicker, type VariantPickerItem } from "@/components/shared/variant-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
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
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { formatDateTime, formatQuantityDisplay } from "@/lib/format";

interface AvailabilityItem {
  variantId: string;
  trackingMode: "CENTRAL" | "WAREHOUSE";
  onHand: string;
  reserved: string;
  available: string;
}

interface AvailabilityResponse {
  storeId: string;
  data: AvailabilityItem[];
  asOf: string;
}

export function AvailabilityChecker() {
  const { stores, activeStoreId } = useSession();
  const [selectedStoreId, setSelectedStoreId] = React.useState("");
  const storeId = selectedStoreId || activeStoreId || "";
  const [selectedVariants, setSelectedVariants] = React.useState<
    VariantPickerItem[]
  >([]);
  const [result, setResult] = React.useState<AvailabilityResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);

  function addVariant(v: VariantPickerItem | null) {
    if (!v) return;
    setSelectedVariants((prev) => {
      if (prev.some((item) => item.id === v.id) || prev.length >= 100) {
        return prev;
      }
      return [...prev, v];
    });
  }

  function removeVariant(id: string) {
    setSelectedVariants((prev) => prev.filter((item) => item.id !== id));
  }

  async function handleCheck() {
    if (!storeId || selectedVariants.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<AvailabilityResponse>(
        `/api/v1/stores/${storeId}/availability${buildQueryString({
          variantIds: selectedVariants.map((v) => v.id).join(","),
        })}`,
      );
      setResult(res);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  const variantMap = React.useMemo(
    () => new Map(selectedVariants.map((v) => [v.id, v])),
    [selectedVariants],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Store Availability"
        description="Batch check live on-hand, reserved, and available stock for up to 100 variants. Lazily expires overdue reservations before computing availability."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Availability" },
        ]}
      />

      <div className="flex flex-col gap-4 rounded-lg border bg-card p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Select
            value={storeId}
            onValueChange={(v) => v && setSelectedStoreId(v)}
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Select store" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {stores.map((s) => (
                  <SelectItem key={s.storeId} value={s.storeId}>
                    {s.storeName} ({s.storeSlug})
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <VariantPicker
            value={null}
            onSelect={addVariant}
            placeholder="Add variant SKU to check..."
          />

          <Button
            type="button"
            disabled={!storeId || selectedVariants.length === 0 || loading}
            onClick={() => void handleCheck()}
          >
            {loading ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <IconSearch data-icon="inline-start" />
            )}
            Check availability ({selectedVariants.length})
          </Button>
        </div>

        {selectedVariants.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {selectedVariants.map((v) => (
              <Badge key={v.id} variant="secondary" className="gap-1.5 pr-1">
                <span className="font-mono">{v.sku}</span>
                <button
                  type="button"
                  onClick={() => removeVariant(v.id)}
                  className="rounded-full p-0.5 hover:bg-muted"
                  aria-label={`Remove ${v.sku}`}
                >
                  <IconX className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        ) : null}
      </div>

      <ProblemAlert error={error} />

      {!result ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconChecklist />
            </EmptyMedia>
            <EmptyTitle>Select a store and variants</EmptyTitle>
            <EmptyDescription>
              Add one or more SKUs above and click Check availability to inspect
              real-time available stock.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <div className="text-xs text-muted-foreground">
            Snapshot as of {formatDateTime(result.asOf)}
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>SKU / Product</TableHead>
                <TableHead>Tracking Mode</TableHead>
                <TableHead className="text-right">On Hand</TableHead>
                <TableHead className="text-right">Reserved</TableHead>
                <TableHead className="text-right">Available</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.data.map((row) => {
                const info = variantMap.get(row.variantId);
                return (
                  <TableRow key={row.variantId}>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-mono text-xs font-semibold">
                          {info?.sku ?? row.variantId}
                        </span>
                        {info ? (
                          <span className="text-xs text-muted-foreground">
                            {info.productName}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={row.trackingMode} />
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatQuantityDisplay(row.onHand, info?.baseUnitCode)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums text-muted-foreground">
                      {formatQuantityDisplay(row.reserved, info?.baseUnitCode)}
                    </TableCell>
                    <TableCell className="text-right font-mono font-semibold tabular-nums">
                      {formatQuantityDisplay(row.available, info?.baseUnitCode)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
