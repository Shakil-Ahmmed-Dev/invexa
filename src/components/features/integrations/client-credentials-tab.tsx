"use client";

import * as React from "react";
import { IconKey, IconPlus, IconRefresh, IconTrash } from "@tabler/icons-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { SecretRevealDialog } from "@/components/shared/secret-reveal-dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import {
  INTEGRATION_SCOPES,
  type IntegrationCredentialDtoShape,
  type IntegrationScope,
} from "@/modules/integrations/schemas";

export function ClientCredentialsTab({
  clientId,
  clientActive,
}: {
  clientId: string;
  clientActive: boolean;
}) {
  const [rows, setRows] = React.useState<IntegrationCredentialDtoShape[]>([]);
  const [includeRevoked, setIncludeRevoked] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [issueOpen, setIssueOpen] = React.useState(false);
  const [rotateTarget, setRotateTarget] =
    React.useState<IntegrationCredentialDtoShape | null>(null);
  const [scopes, setScopes] = React.useState<IntegrationScope[]>([
    "catalog:read",
    "inventory:read",
  ]);
  const [expiresAt, setExpiresAt] = React.useState("");
  const [graceSeconds, setGraceSeconds] = React.useState("3600");
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);

  const [revealSecret, setRevealSecret] = React.useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] =
    React.useState<IntegrationCredentialDtoShape | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: IntegrationCredentialDtoShape[] }>(
        `/api/v1/integrations/clients/${clientId}/credentials${buildQueryString({
          includeRevoked: includeRevoked ? "true" : undefined,
        })}`,
      );
      setRows(res.data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [clientId, includeRevoked]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  function openIssue() {
    setRotateTarget(null);
    setScopes(["catalog:read", "inventory:read"]);
    setExpiresAt("");
    setFormError(null);
    setIssueOpen(true);
  }

  function openRotate(cred: IntegrationCredentialDtoShape) {
    setRotateTarget(cred);
    setScopes([...cred.scopes]);
    setExpiresAt("");
    setGraceSeconds("3600");
    setFormError(null);
    setIssueOpen(true);
  }

  function toggleScope(scope: IntegrationScope) {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      const isoExpiry = expiresAt
        ? new Date(expiresAt).toISOString()
        : undefined;

      if (rotateTarget) {
        const res = await apiFetch<{ apiKey: string }>(
          `/api/v1/integrations/clients/${clientId}/credentials/${rotateTarget.id}/rotate`,
          {
            method: "POST",
            body: JSON.stringify({
              scopes,
              expiresAt: isoExpiry ?? null,
              gracePeriodSeconds: Number.parseInt(graceSeconds, 10) || 0,
            }),
          },
        );
        setIssueOpen(false);
        setRevealSecret(res.apiKey);
      } else {
        const res = await apiFetch<{ apiKey: string }>(
          `/api/v1/integrations/clients/${clientId}/credentials`,
          {
            method: "POST",
            body: JSON.stringify({
              scopes,
              expiresAt: isoExpiry ?? null,
            }),
          },
        );
        setIssueOpen(false);
        setRevealSecret(res.apiKey);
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Switch
            id="cred-revoked"
            checked={includeRevoked}
            onCheckedChange={setIncludeRevoked}
          />
          <Label htmlFor="cred-revoked" className="text-sm font-normal">
            Include revoked keys
          </Label>
        </div>

        {clientActive ? (
          <Button size="sm" onClick={openIssue}>
            <IconPlus data-icon="inline-start" />
            Issue API key
          </Button>
        ) : null}
      </div>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={4} columns={5} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconKey />
            </EmptyMedia>
            <EmptyTitle>No credentials issued</EmptyTitle>
            <EmptyDescription>
              Issue a scoped API key so your ERP client can authenticate with
              Invexa.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Prefix</TableHead>
                <TableHead>Scopes</TableHead>
                <TableHead>Last Used</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-mono text-xs font-semibold">
                    {c.keyPrefix}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {c.scopes.map((s) => (
                        <Badge key={s} variant="outline" className="font-mono text-[10px]">
                          {s}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(c.lastUsedAt)}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {c.expiresAt ? formatDateTime(c.expiresAt) : "Never"}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={c.revokedAt ? "REVOKED" : "ACTIVE"} />
                  </TableCell>
                  <TableCell className="text-right">
                    {!c.revokedAt && clientActive ? (
                      <div className="flex justify-end gap-1.5">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => openRotate(c)}
                        >
                          <IconRefresh data-icon="inline-start" />
                          Rotate
                        </Button>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label="Revoke key"
                          onClick={() => setRevokeTarget(c)}
                        >
                          <IconTrash />
                        </Button>
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={issueOpen} onOpenChange={setIssueOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {rotateTarget
                ? `Rotate key ${rotateTarget.keyPrefix}`
                : "Issue API key"}
            </DialogTitle>
            <DialogDescription>
              Plaintext keys are shown exactly once after creation.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <ProblemAlert error={formError} />
            <FieldGroup>
              <Field>
                <FieldLabel>Scopes</FieldLabel>
                <div className="grid gap-2 sm:grid-cols-2">
                  {INTEGRATION_SCOPES.map((scope) => (
                    <div key={scope} className="flex items-center gap-2">
                      <Checkbox
                        id={`scope-${scope}`}
                        checked={scopes.includes(scope)}
                        onCheckedChange={() => toggleScope(scope)}
                      />
                      <Label
                        htmlFor={`scope-${scope}`}
                        className="font-mono text-xs font-normal"
                      >
                        {scope}
                      </Label>
                    </div>
                  ))}
                </div>
              </Field>
              <Field>
                <FieldLabel htmlFor="cred-exp">
                  Expires at (optional local datetime)
                </FieldLabel>
                <Input
                  id="cred-exp"
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                />
              </Field>
              {rotateTarget ? (
                <Field>
                  <FieldLabel htmlFor="cred-grace">
                    Old key grace period (seconds, 0–86400)
                  </FieldLabel>
                  <Input
                    id="cred-grace"
                    type="number"
                    min={0}
                    max={86400}
                    value={graceSeconds}
                    onChange={(e) => setGraceSeconds(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </Field>
              ) : null}
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setIssueOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || scopes.length === 0}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                {rotateTarget ? "Rotate key" : "Issue key"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <SecretRevealDialog
        open={Boolean(revealSecret)}
        onOpenChange={(o) => !o && setRevealSecret(null)}
        title="API Key Issued"
        description="Pass this credential in X-Api-Key or Authorization: Bearer headers."
        secretLabel="Integration API Key"
        secretValue={revealSecret}
      />

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(o) => !o && setRevokeTarget(null)}
        title="Revoke API key"
        description={`Revoke credential ${revokeTarget?.keyPrefix ?? ""}? Requests using it will immediately fail with 401 CREDENTIAL_REVOKED.`}
        confirmLabel="Revoke key"
        destructive
        onConfirm={async () => {
          if (!revokeTarget) return;
          await apiFetch<void>(
            `/api/v1/integrations/clients/${clientId}/credentials/${revokeTarget.id}`,
            { method: "DELETE" },
          );
          toast.add({ type: "success", title: "API key revoked" });
          await load();
        }}
      />
    </div>
  );
}
