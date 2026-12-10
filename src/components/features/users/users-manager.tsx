"use client";

import * as React from "react";
import { IconEdit, IconPlus, IconSearch, IconShieldLock, IconUsers } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { CursorPagination } from "@/components/shared/cursor-pagination";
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
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

interface StaffUser {
  id: string;
  name: string;
  email: string;
  role: "OWNER" | "ADMIN" | "STORE_MANAGER" | "VIEWER";
  mustChangePassword: boolean;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
}

export function UsersManager() {
  const { isGlobalAdmin } = useSession();
  const [rows, setRows] = React.useState<StaffUser[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const [searchInput, setSearchInput] = React.useState("");
  const [queryText, setQueryText] = React.useState("");
  const [roleFilter, setRoleFilter] = React.useState("ALL");
  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<StaffUser | null>(null);
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [role, setRole] = React.useState<
    "OWNER" | "ADMIN" | "STORE_MANAGER" | "VIEWER"
  >("VIEWER");
  const [mustChangePassword, setMustChangePassword] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  const load = React.useCallback(async () => {
    if (!isGlobalAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: StaffUser[]; nextCursor: string | null }>(
        `/api/v1/users${buildQueryString({
          limit,
          cursor: currentCursor,
          q: queryText || undefined,
          role: roleFilter === "ALL" ? undefined : roleFilter,
        })}`,
      );
      setRows(res.data);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [isGlobalAdmin, limit, currentCursor, queryText, roleFilter]);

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
            User provisioning is restricted to OWNER and ADMIN roles.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  function openCreate() {
    setEditing(null);
    setName("");
    setEmail("");
    setPassword("");
    setRole("VIEWER");
    setMustChangePassword(true);
    setFormError(null);
    setModalOpen(true);
  }

  function openEdit(u: StaffUser) {
    setEditing(u);
    setName(u.name);
    setEmail(u.email);
    setPassword("");
    setRole(u.role);
    setMustChangePassword(u.mustChangePassword);
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await apiFetch(`/api/v1/users/${encodeURIComponent(editing.id)}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: name.trim(),
            role,
            mustChangePassword,
          }),
        });
        toast.add({ type: "success", title: "User updated" });
      } else {
        await apiFetch("/api/v1/users", {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            email: email.trim(),
            password,
            role,
            mustChangePassword,
          }),
        });
        toast.add({ type: "success", title: "User created" });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Staff Users"
        description="Provision human operator accounts and manage global roles. Assign store-scoped roles inside each store's Members tab."
        breadcrumbs={[{ label: "Dashboard", href: "/" }, { label: "Users" }]}
        actions={
          <Button size="sm" onClick={openCreate}>
            <IconPlus data-icon="inline-start" />
            New user
          </Button>
        }
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setQueryText(searchInput.trim());
          setCursorStack([null]);
        }}
        className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-3"
      >
        <Input
          placeholder="Search name or email..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <Select
          value={roleFilter}
          onValueChange={(v) => {
            if (v) {
              setRoleFilter(v);
              setCursorStack([null]);
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">All global roles</SelectItem>
              <SelectItem value="OWNER">OWNER</SelectItem>
              <SelectItem value="ADMIN">ADMIN</SelectItem>
              <SelectItem value="STORE_MANAGER">STORE_MANAGER</SelectItem>
              <SelectItem value="VIEWER">VIEWER</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button type="submit" variant="secondary">
          <IconSearch data-icon="inline-start" />
          Search
        </Button>
      </form>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={5} columns={5} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconUsers />
            </EmptyMedia>
            <EmptyTitle>No users found</EmptyTitle>
            <EmptyDescription>
              Create staff accounts to grant dashboard and store access.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Password Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="font-medium">{u.name}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {u.email}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={u.role} />
                  </TableCell>
                  <TableCell>
                    {u.mustChangePassword ? (
                      <Badge variant="outline">Change required</Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">Active</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(u.createdAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => openEdit(u)}
                    >
                      <IconEdit data-icon="inline-start" />
                      Edit
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <CursorPagination
            hasPrev={cursorStack.length > 1}
            hasNext={Boolean(nextCursor)}
            onFirst={() => setCursorStack([null])}
            onPrev={() => setCursorStack((s) => (s.length > 1 ? s.slice(0, -1) : s))}
            onNext={() => {
              if (nextCursor) setCursorStack((s) => [...s, nextCursor]);
            }}
            limit={limit}
            onLimitChange={(next) => {
              setLimit(next);
              setCursorStack([null]);
            }}
            itemCount={rows.length}
            loading={loading}
          />
        </div>
      )}

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit ${editing.name}` : "Create staff user"}
            </DialogTitle>
            <DialogDescription>
              New accounts default to requiring a password change on first login.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="flex flex-col gap-4">
            <ProblemAlert error={formError} />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="u-name">Full name</FieldLabel>
                <Input
                  id="u-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </Field>
              {!editing ? (
                <>
                  <Field>
                    <FieldLabel htmlFor="u-email">Email</FieldLabel>
                    <Input
                      id="u-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="u-pw">Temporary password</FieldLabel>
                    <Input
                      id="u-pw"
                      type="password"
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                    <FieldDescription>Minimum 8 characters.</FieldDescription>
                  </Field>
                </>
              ) : null}
              <Field>
                <FieldLabel>Global role</FieldLabel>
                <Select
                  value={role}
                  onValueChange={(v) =>
                    v &&
                    setRole(
                      v as "OWNER" | "ADMIN" | "STORE_MANAGER" | "VIEWER",
                    )
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="OWNER">OWNER</SelectItem>
                      <SelectItem value="ADMIN">ADMIN</SelectItem>
                      <SelectItem value="STORE_MANAGER">STORE_MANAGER</SelectItem>
                      <SelectItem value="VIEWER">VIEWER</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <div className="flex items-center justify-between rounded-lg border p-3">
                <Label htmlFor="u-mcp">Require password change at login</Label>
                <Switch
                  id="u-mcp"
                  checked={mustChangePassword}
                  onCheckedChange={setMustChangePassword}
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
                {editing ? "Save changes" : "Create user"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
