"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { IconBox, IconBuildingStore } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import type { VariantPickerItem } from "@/components/shared/variant-picker";
import { Badge } from "@/components/ui/badge";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { NAV_GROUPS } from "./nav-config";

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { isGlobalAdmin, stores, setActiveStoreId } = useSession();
  const [query, setQuery] = React.useState("");
  const [variants, setVariants] = React.useState<VariantPickerItem[]>([]);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        setQuery("");
        setVariants([]);
      }
      onOpenChange(nextOpen);
    },
    [onOpenChange],
  );

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        handleOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, handleOpenChange]);

  React.useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) return;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<{ data: VariantPickerItem[] }>(
          `/api/v1/variants${buildQueryString({ q: trimmed, limit: 8 })}`,
        );
        if (!cancelled) setVariants(res.data);
      } catch {
        if (!cancelled) setVariants([]);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const navItems = React.useMemo(
    () =>
      NAV_GROUPS.filter((g) => !g.adminOnly || isGlobalAdmin).flatMap((g) =>
        g.items.filter((i) => !i.adminOnly || isGlobalAdmin),
      ),
    [isGlobalAdmin],
  );

  function goTo(href: string) {
    onOpenChange(false);
    router.push(href);
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Command palette"
      description="Jump to pages, stores, or search SKUs"
    >
      <Command>
        <CommandInput
          placeholder="Search pages, stores, or type a SKU / product name..."
          value={query}
          onValueChange={(val) => {
            setQuery(val);
            if (!val.trim()) setVariants([]);
          }}
        />
        <CommandList>
          <CommandEmpty>No matching pages or variants.</CommandEmpty>

          {variants.length > 0 ? (
            <>
              <CommandGroup heading="Catalog Variants">
                {variants.map((v) => (
                  <CommandItem
                    key={v.id}
                    value={`${v.sku} ${v.productName}`}
                    onSelect={() => goTo(`/catalog/products/${v.productId}`)}
                  >
                    <IconBox />
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="font-mono text-xs font-medium">
                        {v.sku}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {v.productName}
                      </span>
                    </div>
                    <Badge variant="outline" className="text-[10px]">
                      {v.baseUnitCode}
                    </Badge>
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandSeparator />
            </>
          ) : null}

          <CommandGroup heading="Navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <CommandItem
                  key={item.href}
                  value={item.title}
                  onSelect={() => goTo(item.href)}
                >
                  <Icon />
                  <span>{item.title}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>

          {stores.length > 0 ? (
            <>
              <CommandSeparator />
              <CommandGroup heading="Stores">
                {stores.slice(0, 8).map((store) => (
                  <CommandItem
                    key={store.storeId}
                    value={`${store.storeName} ${store.storeSlug}`}
                    onSelect={() => {
                      setActiveStoreId(store.storeId);
                      goTo(`/stores/${store.storeId}`);
                    }}
                  >
                    <IconBuildingStore />
                    <span>{store.storeName}</span>
                    <span className="ml-auto font-mono text-xs text-muted-foreground">
                      {store.storeSlug}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          ) : null}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
