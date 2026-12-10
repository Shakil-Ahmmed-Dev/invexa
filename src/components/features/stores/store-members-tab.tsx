"use client";

import * as React from "react";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import { toast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";

interface StoreMemberItem {
  storeId: string;
  userId: string;
  name: string;
  email: string;
  role: "STORE_MANAGER" | "VIEWER";
  createdAt: string;
}

interface UserOption {
  id: string;
  name: string;
  email: string;
  role: "OWNER" | "ADMIN" | "STORE_MANAGER" | "VIEWER";
}

export function StoreMembersTab({
  storeId,
  isAdmin,
  isArchived,
}: {
  storeId: string;
  isAdmin: boolean;
  isArchived: boolean;
}) {
  const [members, setMembers] = React.useState<StoreMemberItem[]>([]);
  const [users, setUsers] = React.useState<UserOption[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [addOpen, setAddOpen] = React.useState(false);
  const [selectedUserId, setSelectedUserId] = React.useState("");
  const [role, setRole] = React.useState<"STORE_MANAGER" | "VIEWER">("VIEWER");
  const [saving, setSaving] = React.useState(false);
  const [addError, setAddError] = React.useState<unknown>(null);

  const [removeTarget, setRemoveTarget] =
    React.useState<StoreMemberItem | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: StoreMemberItem[] }>(
        `/api/v1/stores/${storeId}/members`,
      );
      setMembers(res.data);
      if (isAdmin) {
        const uRes = await apiFetch<{ data: UserOption[] }>(
          "/api/v1/users?limit=100",
        );
        setUsers(
          uRes.data.filter((u) => u.role !== "OWNER" && u.role !== "ADMIN"),
        );
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [storeId, isAdmin]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  function openAdd(existing?: StoreMemberItem) {
    setSelectedUserId(existing?.userId ?? users[0]?.id ?? "");
    setRole(existing?.role ?? "VIEWER");
    setAddError(null);
    setAddOpen(true);
  }

  async function handleSaveMember(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedUserId) return;
    setSaving(true);
    setAddError(null);
    try {
      await apiFetch<StoreMemberItem>(
        `/api/v1/stores/${storeId}/members/${encodeURIComponent(selectedUserId)}`,
        {
          method: "PUT",
          body: JSON.stringify({ role }),
        },
      );
      toast.add({ type: "success", title: "Store member saved" });
      setAddOpen(false);
      await load();
    } catch (err) {
      setAddError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <AlertTitle>Implicit administrator access</AlertTitle>
        <AlertDescription>
          Global OWNER and ADMIN users automatically have full access to every
          store and are not listed in store-scoped membership.
        </AlertDescription>
      </Alert>

      {isAdmin && !isArchived ? (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => openAdd()}>
            <IconPlus data-icon="inline-start" />
            Assign member
          </Button>
        </div>
      ) : null}

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={4} columns={4} />
      ) : members.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No store-scoped members</EmptyTitle>
            <EmptyDescription>
              Assign STORE_MANAGER or VIEWER staff members to grant access to
              this store.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Store Role</TableHead>
                <TableHead>Added</TableHead>
                {isAdmin ? (
                  <TableHead className="text-right">Actions</TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((m) => (
                <TableRow key={m.userId}>
                  <TableCell className="font-medium">{m.name}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {m.email}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={m.role} />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(m.createdAt)}
                  </TableCell>
                  {isAdmin ? (
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1.5">
                        {!isArchived ? (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => openAdd(m)}
                          >
                            Change role
                          </Button>
                        ) : null}
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label={`Remove ${m.name}`}
                          onClick={() => setRemoveTarget(m)}
                        >
                          <IconTrash />
                        </Button>
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assign store member</DialogTitle>
            <DialogDescription>
              Grant STORE_MANAGER or VIEWER permissions for this store.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveMember} className="flex flex-col gap-4">
            <ProblemAlert error={addError} />
            <FieldGroup>
              <Field>
                <FieldLabel>Staff user</FieldLabel>
                <Select
                  value={selectedUserId}
                  onValueChange={(v) => v && setSelectedUserId(v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select user" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {users.map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          {u.name} ({u.email})
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>Store role</FieldLabel>
                <Select
                  value={role}
                  onValueChange={(v) =>
                    v && setRole(v as "STORE_MANAGER" | "VIEWER")
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="STORE_MANAGER">STORE_MANAGER</SelectItem>
                      <SelectItem value="VIEWER">VIEWER</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !selectedUserId}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Save access
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onOpenChange={(o) => !o && setRemoveTarget(null)}
        title="Remove store member"
        description={`Remove ${removeTarget?.name ?? "this user"}'s access to this store?`}
        confirmLabel="Remove member"
        destructive
        onConfirm={async () => {
          if (!removeTarget) return;
          await apiFetch<void>(
            `/api/v1/stores/${storeId}/members/${encodeURIComponent(removeTarget.userId)}`,
            { method: "DELETE" },
          );
          toast.add({ type: "success", title: "Store member removed" });
          await load();
        }}
      />
    </div>
  );
}
