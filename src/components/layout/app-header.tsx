"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconSearch } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ThemeToggleButton } from "./theme-toggle-button";

const SEGMENT_LABELS: Record<string, string> = {
  catalog: "Catalog",
  products: "Products",
  categories: "Categories",
  brands: "Brands",
  units: "Units",
  inventory: "Inventory",
  movements: "Movements",
  transfers: "Transfers",
  reconciliation: "Reconciliation",
  stores: "Stores",
  warehouses: "Warehouses",
  users: "Users",
  availability: "Availability",
  reservations: "Reservations",
  returns: "Returns",
  integrations: "Integrations",
  adapters: "Adapters",
  imports: "Imports",
  outbox: "Outbox",
  ops: "Observability",
  "audit-logs": "Audit Logs",
};

export function AppHeader({
  onOpenCommandPalette,
}: {
  onOpenCommandPalette: () => void;
}) {
  const pathname = usePathname();
  const { activeStore } = useSession();

  const segments = React.useMemo(
    () => pathname.split("/").filter(Boolean),
    [pathname],
  );

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b bg-background/95 px-4 backdrop-blur-xs">
      <div className="flex min-w-0 items-center gap-2">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mr-1 h-4" />
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              {segments.length === 0 ? (
                <BreadcrumbPage>Dashboard</BreadcrumbPage>
              ) : (
                <BreadcrumbLink render={<Link href="/" />}>
                  Dashboard
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
            {segments.map((seg, idx) => {
              const href = `/${segments.slice(0, idx + 1).join("/")}`;
              const isLast = idx === segments.length - 1;
              const label =
                SEGMENT_LABELS[seg] ??
                (seg.length > 18 ? `${seg.slice(0, 8)}…` : seg);

              return (
                <React.Fragment key={href}>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    {isLast ? (
                      <BreadcrumbPage>{label}</BreadcrumbPage>
                    ) : (
                      <BreadcrumbLink render={<Link href={href} />}>
                        {label}
                      </BreadcrumbLink>
                    )}
                  </BreadcrumbItem>
                </React.Fragment>
              );
            })}
          </BreadcrumbList>
        </Breadcrumb>
      </div>

      <div className="flex items-center gap-2">
        {activeStore ? (
          <Link
            href={`/stores/${activeStore.storeId}`}
            className="hidden items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors hover:bg-muted sm:inline-flex"
          >
            <span className="max-w-36 truncate font-medium">
              {activeStore.storeName}
            </span>
            <StatusBadge status={activeStore.role} />
          </Link>
        ) : null}

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpenCommandPalette}
          className="gap-2 text-muted-foreground"
        >
          <IconSearch data-icon="inline-start" />
          <span className="hidden sm:inline">Quick jump</span>
          <Kbd className="hidden md:inline-flex">Ctrl+K</Kbd>
        </Button>

        <ThemeToggleButton />
      </div>
    </header>
  );
}
