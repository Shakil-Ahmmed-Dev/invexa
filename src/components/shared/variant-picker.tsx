"use client";

import * as React from "react";
import { IconCheck, IconSelector, IconX } from "@tabler/icons-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { cn } from "@/lib/utils";

export interface VariantPickerItem {
  id: string;
  productId: string;
  productName: string;
  productSlug: string;
  productStatus: "DRAFT" | "ACTIVE" | "ARCHIVED";
  sku: string;
  barcode: string | null;
  baseUnitCode: string;
  measurementDimension: "COUNT" | "MASS" | "VOLUME" | "LENGTH";
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
}

export function VariantPicker({
  value,
  selectedLabel,
  onSelect,
  statusFilter,
  placeholder = "Search SKU, barcode, or product...",
  disabled = false,
  allowClear = false,
  className,
}: {
  value: string | null;
  selectedLabel?: string;
  onSelect: (variant: VariantPickerItem | null) => void;
  statusFilter?: "DRAFT" | "ACTIVE" | "ARCHIVED";
  placeholder?: string;
  disabled?: boolean;
  allowClear?: boolean;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [items, setItems] = React.useState<VariantPickerItem[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [resolvedItem, setResolvedItem] = React.useState<VariantPickerItem | null>(
    null,
  );

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiFetch<{ data: VariantPickerItem[] }>(
          `/api/v1/variants${buildQueryString({
            q: query.trim() || undefined,
            status: statusFilter,
            limit: 25,
          })}`,
        );
        if (!cancelled) {
          setItems(res.data);
        }
      } catch {
        if (!cancelled) setItems([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, statusFilter]);

  const activeItem =
    items.find((item) => item.id === value) ??
    (resolvedItem?.id === value ? resolvedItem : null);

  const buttonLabel = activeItem
    ? `${activeItem.sku} — ${activeItem.productName}`
    : selectedLabel ?? (value ? value : placeholder);

  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              className="w-full justify-between font-normal"
            />
          }
        >
          <span className={cn("truncate", !value && "text-muted-foreground")}>
            {buttonLabel}
          </span>
          <IconSelector data-icon="inline-end" className="text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent className="w-[360px] p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput
              placeholder={placeholder}
              value={query}
              onValueChange={setQuery}
            />
            <CommandList>
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
                  <Spinner />
                  Searching variants...
                </div>
              ) : items.length === 0 ? (
                <CommandEmpty>No matching variants found.</CommandEmpty>
              ) : (
                <CommandGroup>
                  {items.map((item) => {
                    const selected = item.id === value;
                    return (
                      <CommandItem
                        key={item.id}
                        value={item.id}
                        onSelect={() => {
                          setResolvedItem(item);
                          onSelect(item);
                          setOpen(false);
                        }}
                      >
                        <IconCheck
                          className={cn(
                            "shrink-0",
                            selected ? "opacity-100" : "opacity-0",
                          )}
                        />
                        <div className="flex min-w-0 flex-1 flex-col">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-medium">
                              {item.sku}
                            </span>
                            <Badge variant="outline" className="text-[10px]">
                              {item.baseUnitCode}
                            </Badge>
                          </div>
                          <span className="truncate text-xs text-muted-foreground">
                            {item.productName}
                          </span>
                        </div>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {allowClear && value ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={disabled}
          aria-label="Clear variant filter"
          onClick={() => {
            setResolvedItem(null);
            onSelect(null);
          }}
        >
          <IconX />
        </Button>
      ) : null}
    </div>
  );
}
