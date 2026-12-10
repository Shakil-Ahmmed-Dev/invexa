"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  IconBoxSeam,
  IconBuildingStore,
  IconCheck,
  IconChevronRight,
  IconKey,
  IconLogout,
  IconSelector,
} from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { StatusBadge } from "@/components/shared/status-badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { toast } from "@/components/ui/toast";
import { authClient } from "@/lib/auth-client";
import { NAV_GROUPS } from "./nav-config";

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "IN";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function AppSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, stores, activeStore, setActiveStoreId, isGlobalAdmin } =
    useSession();

  const visibleGroups = React.useMemo(
    () =>
      NAV_GROUPS.filter((group) => !group.adminOnly || isGlobalAdmin).map(
        (group) => ({
          ...group,
          items: group.items.filter((item) => !item.adminOnly || isGlobalAdmin),
        }),
      ),
    [isGlobalAdmin],
  );

  async function handleSignOut() {
    try {
      await authClient.signOut();
      router.replace("/login");
      router.refresh();
    } catch {
      toast.add({
        type: "error",
        title: "Sign out failed",
        description: "Please try again.",
      });
    }
  }

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link href="/" />}>
              <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <IconBoxSeam />
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">Invexa</span>
                <span className="truncate text-xs text-muted-foreground">
                  Control Plane
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>

          {stores.length > 0 ? (
            <SidebarMenuItem>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <SidebarMenuButton
                      size="sm"
                      variant="outline"
                      tooltip={activeStore?.storeName ?? "Select store"}
                    />
                  }
                >
                  <IconBuildingStore />
                  <span className="truncate">
                    {activeStore?.storeName ?? "Select store"}
                  </span>
                  <IconSelector className="ml-auto" />
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-64" align="start">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Active Store</DropdownMenuLabel>
                    {stores.map((store) => (
                      <DropdownMenuItem
                        key={store.storeId}
                        onClick={() => setActiveStoreId(store.storeId)}
                      >
                        <IconCheck
                          className={
                            store.storeId === activeStore?.storeId
                              ? "opacity-100"
                              : "opacity-0"
                          }
                        />
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate font-medium">
                            {store.storeName}
                          </span>
                          <span className="truncate font-mono text-[11px] text-muted-foreground">
                            {store.storeSlug}
                          </span>
                        </div>
                        {store.storeStatus === "ARCHIVED" ? (
                          <StatusBadge status="ARCHIVED" />
                        ) : null}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                  {activeStore ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuGroup>
                        <DropdownMenuItem
                          render={
                            <Link href={`/stores/${activeStore.storeId}`} />
                          }
                        >
                          <IconChevronRight />
                          Open store workspace
                        </DropdownMenuItem>
                      </DropdownMenuGroup>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          ) : null}
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {visibleGroups.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const isActive = item.exact
                    ? pathname === item.href
                    : pathname === item.href ||
                      pathname.startsWith(`${item.href}/`);
                  const Icon = item.icon;
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        isActive={isActive}
                        tooltip={item.title}
                        render={<Link href={item.href} />}
                      >
                        <Icon />
                        <span>{item.title}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarMenuButton
                    size="lg"
                    tooltip={user.name}
                  />
                }
              >
                <Avatar className="size-8">
                  <AvatarFallback>{getInitials(user.name)}</AvatarFallback>
                </Avatar>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-medium">{user.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {user.email}
                  </span>
                </div>
                <IconSelector className="ml-auto" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-60" align="end" side="top">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="flex items-center justify-between gap-2">
                    <span className="truncate">{user.name}</span>
                    <StatusBadge status={user.role} />
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem render={<Link href="/change-password" />}>
                    <IconKey />
                    Change password
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={handleSignOut}
                  >
                    <IconLogout />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
