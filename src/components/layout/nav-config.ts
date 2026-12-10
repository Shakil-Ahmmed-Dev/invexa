import {
  IconActivity,
  IconArrowsLeftRight,
  IconBox,
  IconBoxSeam,
  IconBuildingStore,
  IconBuildingWarehouse,
  IconChecklist,
  IconClipboardCheck,
  IconFileAnalytics,
  IconHistory,
  IconHome,
  IconKey,
  IconLayersSubtract,
  IconPlugConnected,
  IconReceiptRefund,
  IconRuler,
  IconSend,
  IconTags,
  IconUsers,
} from "@tabler/icons-react";
import type * as React from "react";

export interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
  exact?: boolean;
}

export interface NavGroup {
  label: string;
  adminOnly?: boolean;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { title: "Dashboard", href: "/", icon: IconHome, exact: true },
    ],
  },
  {
    label: "Catalog",
    items: [
      { title: "Products", href: "/catalog/products", icon: IconBox },
      { title: "Categories", href: "/catalog/categories", icon: IconLayersSubtract },
      { title: "Brands", href: "/catalog/brands", icon: IconTags },
      { title: "Units", href: "/catalog/units", icon: IconRuler },
    ],
  },
  {
    label: "Inventory",
    items: [
      { title: "Stock Balances", href: "/inventory", icon: IconBoxSeam, exact: true },
      { title: "Movements", href: "/inventory/movements", icon: IconHistory },
      { title: "Transfers", href: "/inventory/transfers", icon: IconArrowsLeftRight },
      {
        title: "Reconciliation",
        href: "/inventory/reconciliation",
        icon: IconClipboardCheck,
        adminOnly: true,
      },
    ],
  },
  {
    label: "Commerce",
    items: [
      { title: "Availability", href: "/availability", icon: IconChecklist },
      { title: "Reservations", href: "/reservations", icon: IconFileAnalytics },
      { title: "Returns", href: "/returns", icon: IconReceiptRefund },
    ],
  },
  {
    label: "Organization",
    items: [
      { title: "Stores", href: "/stores", icon: IconBuildingStore },
      {
        title: "Warehouses",
        href: "/warehouses",
        icon: IconBuildingWarehouse,
        adminOnly: true,
      },
      { title: "Users", href: "/users", icon: IconUsers, adminOnly: true },
    ],
  },
  {
    label: "Integrations",
    adminOnly: true,
    items: [
      { title: "ERP Clients", href: "/integrations", icon: IconPlugConnected, exact: true },
      { title: "ERP Adapters", href: "/integrations/adapters", icon: IconKey },
      { title: "Outbox", href: "/outbox", icon: IconSend },
    ],
  },
  {
    label: "Observability",
    adminOnly: true,
    items: [
      { title: "Ops Metrics", href: "/ops", icon: IconActivity, exact: true },
      { title: "Audit Logs", href: "/ops/audit-logs", icon: IconHistory },
    ],
  },
];
