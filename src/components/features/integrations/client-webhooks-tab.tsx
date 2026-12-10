"use client";

import * as React from "react";
import { IconEdit, IconPlus, IconRefresh, IconTrash, IconWebhook } from "@tabler/icons-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { SecretRevealDialog } from "@/components/shared/secret-reveal-dialog";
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
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { WebhookEndpointShape } from "@/modules/outbox/schemas";

export function ClientWebhooksTab({ clientId }: { clientId: string }) {
  const [rows, setRows] = React.useState<WebhookEndpointShape[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<WebhookEndpointShape | null>(null);
  const [url, setUrl] = React.useState("");
  const [isActive, setIsActive] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);

  const [revealSecret, setRevealSecret] = React.useState<string | null>(null);
  const [rotateTarget, setRotateTarget] =
    React.useState<WebhookEndpointShape | null>(null);
  const [deactivateTarget, setDeactivateTarget] =
    React.useState<WebhookEndpointShape | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: WebhookEndpointShape[] }>(
        `/api/v1/integrations/clients/${clientId}/webhooks`,
      );
      setRows(res.data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  function openCreate() {
    setEditing(null);
    setUrl("https://");
    setIsActive(true);
    setFormError(null);
    setModalOpen(true);
  }

  function openEdit(w: WebhookEndpointShape) {
    setEditing(w);
    setUrl(w.url);
    setIsActive(w.isActive);
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await apiFetch(
          `/api/v1/integrations/clients/${clientId}/webhooks/${editing.id}`,
          {
            method: "PATCH",
            body: JSON.stringify({ url: url.trim(), isActive }),
          },
        );
        toast.add({ type: "success", title: "Webhook updated" });
        setModalOpen(false);
      } else {
        const res = await apiFetch<{ signingSecret: string }>(
          `/api/v1/integrations/clients/${clientId}/webhooks`,
          {
            method: "POST",
            body: JSON.stringify({ url: url.trim(), isActive }),
          },
        );
        setModalOpen(false);
        setRevealSecret(res.signingSecret);
      }
      await load();
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button size="sm" onClick={openCreate}>
          <IconPlus data-icon="inline-start" />
          Add webhook endpoint
        </Button>
      </div>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={3} columns={5} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconWebhook />
            </EmptyMedia>
            <EmptyTitle>No webhook endpoints</EmptyTitle>
            <EmptyDescription>
              Register an HTTPS endpoint to receive HMAC-SHA256 signed outbox
              events.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Endpoint URL</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Rotation Grace</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((w) => (
                <TableRow key={w.id}>
                  <TableCell className="max-w-sm truncate font-mono text-xs">
                    {w.url}
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      status={w.isActive ? "ACTIVE" : "ARCHIVED"}
                      label={w.isActive ? "Active" : "Inactive"}
                    />
                  </TableCell>
                  <TableCell>
                    {w.hasPreviousSecret ? (
                      <Badge variant="outline" className="text-xs">
                        Dual-secret (24h)
                      </Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">Single</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(w.updatedAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1.5">
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => openEdit(w)}
                      >
                        <IconEdit data-icon="inline-start" />
                        Edit
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setRotateTarget(w)}
                      >
                        <IconRefresh data-icon="inline-start" />
                        Rotate secret
                      </Button>
                      {w.isActive ? (
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label="Deactivate webhook"
                          onClick={() => setDeactivateTarget(w)}
                        >
                          <IconTrash />
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing ? "Edit webhook endpoint" : "Add webhook endpoint"}
            </DialogTitle>
            <DialogDescription>
              One active endpoint is allowed per integration client.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <ProblemAlert error={formError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="wh-url">Endpoint URL</FieldLabel>
                <Input
                  id="wh-url"
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="font-mono"
                  required
                />
              </Field>
              <div className="flex items-center justify-between rounded-lg border p-3">
                <Label htmlFor="wh-active">Active</Label>
                <Switch
                  id="wh-active"
                  checked={isActive}
                  onCheckedChange={setIsActive}
                />
              </div>
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setModalOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Save endpoint
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(rotateTarget)}
        onOpenChange={(o) => !o && setRotateTarget(null)}
        title="Rotate signing secret"
        description="Generates a new HMAC-SHA256 signing secret and keeps the previous secret valid for 24 hours."
        confirmLabel="Rotate secret"
        onConfirm={async () => {
          if (!rotateTarget) return;
          const res = await apiFetch<{ signingSecret: string }>(
            `/api/v1/integrations/clients/${clientId}/webhooks/${rotateTarget.id}/rotate-secret`,
            { method: "POST" },
          );
          setRevealSecret(res.signingSecret);
          await load();
        }}
      />

      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        onOpenChange={(o) => !o && setDeactivateTarget(null)}
        title="Deactivate webhook endpoint"
        description={`Deactivate ${deactivateTarget?.url ?? ""}? New events will no longer deliver to this endpoint.`}
        confirmLabel="Deactivate"
        destructive
        onConfirm={async () => {
          if (!deactivateTarget) return;
          await apiFetch<void>(
            `/api/v1/integrations/clients/${clientId}/webhooks/${deactivateTarget.id}`,
            { method: "DELETE" },
          );
          toast.add({ type: "success", title: "Webhook deactivated" });
          await load();
        }}
      />

      <SecretRevealDialog
        open={Boolean(revealSecret)}
        onOpenChange={(o) => !o && setRevealSecret(null)}
        title="Webhook Signing Secret"
        description="Verify X-Invexa-Signature (HMAC-SHA256 over timestamp.rawBody) using this secret."
        secretLabel="Signing Secret"
        secretValue={revealSecret}
      />
    </div>
  );
}
