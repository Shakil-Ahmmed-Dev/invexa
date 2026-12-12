"use client";

import * as React from "react";
import Link from "next/link";
import { IconArchive, IconEdit, IconRestore } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/api-client";
import { StoreMembersTab } from "./store-members-tab";
import { StoreProductsTab } from "./store-products-tab";
import { StoreSettingsTab, type StoreSettingsData } from "./store-settings-tab";
import { StoreWarehousesTab } from "./store-warehouses-tab";
import { ReservationsView } from "@/components/features/reservations/reservations-view";

interface StoreDetailData {
  id: string;
  name: string;
  slug: string;
  status: "ACTIVE" | "ARCHIVED";
  role: "OWNER" | "ADMIN" | "STORE_MANAGER" | "VIEWER";
  settings: StoreSettingsData | null;
}

export function StoreWorkspace({ storeId }: { storeId: string }) {
  const { isGlobalAdmin } = useSession();
  const [store, setStore] = React.useState<StoreDetailData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [renameOpen, setRenameOpen] = React.useState(false);
  const [renameName, setRenameName] = React.useState("");
  const [renameSlug, setRenameSlug] = React.useState("");
  const [renameSaving, setRenameSaving] = React.useState(false);
  const [renameError, setRenameError] = React.useState<unknown>(null);

  const [archiveConfirmOpen, setArchiveConfirmOpen] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<StoreDetailData>(`/api/v1/stores/${storeId}`);
      setStore(data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  if (loading) return <DataTableSkeleton rows={5} columns={4} />;

  if (!store) {
    return (
      <div className="flex flex-col gap-4">
        <ProblemAlert error={error} />
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href="/stores" />}
        >
          Back to stores
        </Button>
      </div>
    );
  }

  const isArchived = store.status === "ARCHIVED";
  const canWriteProducts =
    !isArchived &&
    (isGlobalAdmin || store.role === "STORE_MANAGER");
  const canViewMembers =
    isGlobalAdmin || store.role === "STORE_MANAGER";

  function openRename() {
    if (!store) return;
    setRenameName(store.name);
    setRenameSlug(store.slug);
    setRenameError(null);
    setRenameOpen(true);
  }

  async function handleRename(event: React.FormEvent) {
    event.preventDefault();
    setRenameSaving(true);
    setRenameError(null);
    try {
      await apiFetch(`/api/v1/stores/${storeId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: renameName.trim(),
          slug: renameSlug.trim(),
        }),
      });
      toast.add({ type: "success", title: "Store updated" });
      setRenameOpen(false);
      await load();
    } catch (err) {
      setRenameError(err);
    } finally {
      setRenameSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={store.name}
        description={`Slug: ${store.slug} · Currency: ${store.settings?.currencyCode ?? "Unconfigured"} · Policy: ${store.settings?.reservationPolicyType ?? "—"}`}
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Stores", href: "/stores" },
          { label: store.name },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={store.status} />
            <StatusBadge status={store.role} />
            {isGlobalAdmin ? (
              <>
                {!isArchived ? (
                  <Button size="sm" variant="outline" onClick={openRename}>
                    <IconEdit data-icon="inline-start" />
                    Rename
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant={isArchived ? "outline" : "destructive"}
                  onClick={() => setArchiveConfirmOpen(true)}
                >
                  {isArchived ? (
                    <IconRestore data-icon="inline-start" />
                  ) : (
                    <IconArchive data-icon="inline-start" />
                  )}
                  {isArchived ? "Unarchive" : "Archive"}
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      <Tabs defaultValue="products">
        <TabsList>
          <TabsTrigger value="products">Products & Pricing</TabsTrigger>
          <TabsTrigger value="reservations">Reservations</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
          <TabsTrigger value="warehouses">Warehouses</TabsTrigger>
          {canViewMembers ? (
            <TabsTrigger value="members">Members</TabsTrigger>
          ) : null}
        </TabsList>

        <TabsContent value="products" className="pt-4">
          <StoreProductsTab storeId={storeId} canWrite={canWriteProducts} />
        </TabsContent>

        <TabsContent value="reservations" className="pt-4">
          <ReservationsView fixedStoreId={storeId} />
        </TabsContent>

        <TabsContent value="settings" className="pt-4">
          <StoreSettingsTab
            storeId={storeId}
            settings={store.settings}
            isAdmin={isGlobalAdmin}
            isArchived={isArchived}
            onUpdated={load}
          />
        </TabsContent>

        <TabsContent value="warehouses" className="pt-4">
          <StoreWarehousesTab
            storeId={storeId}
            isAdmin={isGlobalAdmin}
            isArchived={isArchived}
          />
        </TabsContent>

        {canViewMembers ? (
          <TabsContent value="members" className="pt-4">
            <StoreMembersTab
              storeId={storeId}
              isAdmin={isGlobalAdmin}
              isArchived={isArchived}
            />
          </TabsContent>
        ) : null}
      </Tabs>

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename store</DialogTitle>
            <DialogDescription>
              Update display name or URL slug.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRename} className="flex flex-col gap-4">
            <ProblemAlert error={renameError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="rs-name">Name</FieldLabel>
                <Input
                  id="rs-name"
                  value={renameName}
                  onChange={(e) => setRenameName(e.target.value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="rs-slug">Slug</FieldLabel>
                <Input
                  id="rs-slug"
                  value={renameSlug}
                  onChange={(e) => setRenameSlug(e.target.value)}
                  className="font-mono"
                  required
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRenameOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={renameSaving}>
                {renameSaving ? <Spinner data-icon="inline-start" /> : null}
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={archiveConfirmOpen}
        onOpenChange={setArchiveConfirmOpen}
        title={isArchived ? "Unarchive store" : "Archive store"}
        description={
          isArchived
            ? `Restore ${store.name} to ACTIVE status?`
            : `Archive ${store.name}? Archived stores block new reservations, returns, and settings changes.`
        }
        confirmLabel={isArchived ? "Unarchive" : "Archive"}
        destructive={!isArchived}
        onConfirm={async () => {
          await apiFetch(`/api/v1/stores/${storeId}`, {
            method: "PATCH",
            body: JSON.stringify({
              status: isArchived ? "ACTIVE" : "ARCHIVED",
            }),
          });
          toast.add({
            type: "success",
            title: isArchived ? "Store unarchived" : "Store archived",
          });
          await load();
        }}
      />
    </div>
  );
}
