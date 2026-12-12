"use client";

import * as React from "react";
import Link from "next/link";
import { IconEdit, IconShieldLock } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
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
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/api-client";
import type { IntegrationClientDetailShape } from "@/modules/integrations/schemas";
import { ClientCredentialsTab } from "./client-credentials-tab";
import { ClientImportsTab } from "./client-imports-tab";
import { ClientMappingsTab } from "./client-mappings-tab";
import { ClientWebhooksTab } from "./client-webhooks-tab";

export function IntegrationClientDetailView({
  clientId,
}: {
  clientId: string;
}) {
  const { isGlobalAdmin, stores } = useSession();
  const [client, setClient] =
    React.useState<IntegrationClientDetailShape | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [editOpen, setEditOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [erpKey, setErpKey] = React.useState("");
  const [status, setStatus] = React.useState<"ACTIVE" | "REVOKED" | "ARCHIVED">(
    "ACTIVE",
  );
  const [saving, setSaving] = React.useState(false);
  const [editError, setEditError] = React.useState<unknown>(null);

  const load = React.useCallback(async () => {
    if (!isGlobalAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<IntegrationClientDetailShape>(
        `/api/v1/integrations/clients/${clientId}`,
      );
      setClient(data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [clientId, isGlobalAdmin]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  if (!isGlobalAdmin) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <IconShieldLock />
          </EmptyMedia>
          <EmptyTitle>Administrator access required</EmptyTitle>
          <EmptyDescription>
            Integration administration is restricted to OWNER and ADMIN roles.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (loading) return <DataTableSkeleton rows={5} columns={4} />;

  if (!client) {
    return (
      <div className="flex flex-col gap-4">
        <ProblemAlert error={error} />
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href="/integrations" />}
        >
          Back to clients
        </Button>
      </div>
    );
  }

  const storeName =
    stores.find((s) => s.storeId === client.storeId)?.storeName ??
    client.storeId;

  function openEdit() {
    if (!client) return;
    setName(client.name);
    setErpKey(client.erpKey);
    setStatus(client.status);
    setEditError(null);
    setEditOpen(true);
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setEditError(null);
    try {
      await apiFetch(`/api/v1/integrations/clients/${clientId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          erpKey: erpKey.trim().toLowerCase(),
          status,
        }),
      });
      toast.add({ type: "success", title: "Client updated" });
      setEditOpen(false);
      await load();
    } catch (err) {
      setEditError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={client.name}
        description={`Store: ${storeName} · Adapter: ${client.erpKey}`}
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "ERP Clients", href: "/integrations" },
          { label: client.name },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="font-mono text-xs">
              {client.erpKey}
            </Badge>
            <StatusBadge status={client.status} />
            <Button size="sm" variant="outline" onClick={openEdit}>
              <IconEdit data-icon="inline-start" />
              Edit client
            </Button>
          </div>
        }
      />

      <Tabs defaultValue="credentials">
        <TabsList>
          <TabsTrigger value="credentials">Credentials</TabsTrigger>
          <TabsTrigger value="webhooks">Webhooks</TabsTrigger>
          <TabsTrigger value="mappings">Product Mappings</TabsTrigger>
          <TabsTrigger value="imports">Migration Imports</TabsTrigger>
        </TabsList>

        <TabsContent value="credentials" className="pt-4">
          <ClientCredentialsTab
            clientId={clientId}
            clientActive={client.status === "ACTIVE"}
          />
        </TabsContent>

        <TabsContent value="webhooks" className="pt-4">
          <ClientWebhooksTab clientId={clientId} />
        </TabsContent>

        <TabsContent value="mappings" className="pt-4">
          <ClientMappingsTab clientId={clientId} />
        </TabsContent>

        <TabsContent value="imports" className="pt-4">
          <ClientImportsTab clientId={clientId} />
        </TabsContent>
      </Tabs>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit integration client</DialogTitle>
            <DialogDescription>
              Archiving revokes active API credentials.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="flex flex-col gap-4">
            <ProblemAlert error={editError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="ec-name">Name</FieldLabel>
                <Input
                  id="ec-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="ec-erp">ERP Key</FieldLabel>
                <Input
                  id="ec-erp"
                  value={erpKey}
                  onChange={(e) => setErpKey(e.target.value)}
                  className="font-mono"
                  required
                />
              </Field>
              <Field>
                <FieldLabel>Status</FieldLabel>
                <Select
                  value={status}
                  onValueChange={(v) =>
                    v && setStatus(v as "ACTIVE" | "REVOKED" | "ARCHIVED")
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="ACTIVE">ACTIVE</SelectItem>
                      <SelectItem value="REVOKED">REVOKED</SelectItem>
                      <SelectItem value="ARCHIVED">ARCHIVED</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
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
              <Button type="submit" disabled={saving}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Save client
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
