"use client";

import * as React from "react";
import { IconSearch, IconShieldLock } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { CursorPagination } from "@/components/shared/cursor-pagination";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { JsonViewer } from "@/components/shared/json-viewer";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";

interface AuditLogEntry {
  id: string;
  actorType: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  requestId: string | null;
  ip: string | null;
  createdAt: string;
}

export function AuditLogExplorer() {
  const { isGlobalAdmin } = useSession();
  const [rows, setRows] = React.useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);
  const [selected, setSelected] = React.useState<AuditLogEntry | null>(null);

  const [actorType, setActorType] = React.useState<string>("ALL");
  const [action, setAction] = React.useState("");
  const [entityType, setEntityType] = React.useState("");
  const [entityId, setEntityId] = React.useState("");
  const [requestId, setRequestId] = React.useState("");

  const [limit, setLimit] = React.useState(25);
  const [cursorStack, setCursorStack] = React.useState<Array<string | null>>([
    null,
  ]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? undefined;

  const load = React.useCallback(async () => {
    if (!isGlobalAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        data: AuditLogEntry[];
        nextCursor: string | null;
      }>(
        `/api/v1/ops/audit-logs${buildQueryString({
          limit,
          cursor: currentCursor,
          actorType: actorType === "ALL" ? undefined : actorType,
          action: action.trim() || undefined,
          entityType: entityType.trim() || undefined,
          entityId: entityId.trim() || undefined,
          requestId: requestId.trim() || undefined,
        })}`,
      );
      setRows(res.data);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [
    isGlobalAdmin,
    limit,
    currentCursor,
    actorType,
    action,
    entityType,
    entityId,
    requestId,
  ]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  function applyFilters(event: React.FormEvent) {
    event.preventDefault();
    setCursorStack([null]);
  }

  if (!isGlobalAdmin) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <IconShieldLock />
          </EmptyMedia>
          <EmptyTitle>Administrator access required</EmptyTitle>
          <EmptyDescription>
            Audit logs are restricted to OWNER and ADMIN roles.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Audit Logs"
        description="Append-only trail of administrative, inventory, and integration mutations."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Ops Metrics", href: "/ops" },
          { label: "Audit Logs" },
        ]}
      />

      <form
        onSubmit={applyFilters}
        className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6"
      >
        <Select
          value={actorType}
          onValueChange={(v) => {
            if (v) {
              setActorType(v);
              setCursorStack([null]);
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Actor type" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">All actors</SelectItem>
              <SelectItem value="USER">USER</SelectItem>
              <SelectItem value="INTEGRATION">INTEGRATION</SelectItem>
              <SelectItem value="SYSTEM">SYSTEM</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        <Input
          placeholder="Action (e.g. store.created)"
          value={action}
          onChange={(e) => setAction(e.target.value)}
        />
        <Input
          placeholder="Entity type"
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
        />
        <Input
          placeholder="Entity ID"
          value={entityId}
          onChange={(e) => setEntityId(e.target.value)}
        />
        <Input
          placeholder="Request ID"
          value={requestId}
          onChange={(e) => setRequestId(e.target.value)}
        />
        <Button type="submit" variant="secondary">
          <IconSearch data-icon="inline-start" />
          Apply filters
        </Button>
      </form>

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={6} columns={5} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No audit entries match these filters</EmptyTitle>
            <EmptyDescription>
              Clear filters or perform an administrative action to record events.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Entity</TableHead>
                <TableHead>Request ID</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow
                  key={row.id}
                  className="cursor-pointer"
                  onClick={() => setSelected(row)}
                >
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateTime(row.createdAt)}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={row.actorType} />
                      <span className="max-w-28 truncate font-mono text-xs">
                        {row.actorId ?? "—"}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs font-medium">
                    {row.action}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {row.entityType}
                    {row.entityId ? `:${row.entityId.slice(0, 12)}` : ""}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {row.requestId ?? "—"}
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

      <Sheet open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle className="font-mono text-base">
              {selected?.action ?? "Audit entry"}
            </SheetTitle>
            <SheetDescription>
              {selected ? formatDateTime(selected.createdAt) : ""}
            </SheetDescription>
          </SheetHeader>

          {selected ? (
            <div className="flex flex-col gap-4 px-4 pb-6 text-sm">
              <div className="grid grid-cols-2 gap-2 rounded-lg border p-3 text-xs">
                <div>
                  <span className="text-muted-foreground">Actor</span>
                  <div className="font-mono">
                    {selected.actorType} ({selected.actorId ?? "—"})
                  </div>
                </div>
                <div>
                  <span className="text-muted-foreground">Entity</span>
                  <div className="break-all font-mono">
                    {selected.entityType}:{selected.entityId ?? "—"}
                  </div>
                </div>
                <div>
                  <span className="text-muted-foreground">Request ID</span>
                  <div className="break-all font-mono">
                    {selected.requestId ?? "—"}
                  </div>
                </div>
                <div>
                  <span className="text-muted-foreground">IP</span>
                  <div className="font-mono">{selected.ip ?? "—"}</div>
                </div>
              </div>

              <JsonViewer title="Before snapshot" data={selected.before} />
              <JsonViewer title="After snapshot" data={selected.after} />
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
