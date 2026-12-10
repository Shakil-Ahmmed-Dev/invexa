"use client";

import * as React from "react";
import { IconRefresh, IconSend, IconShieldLock } from "@tabler/icons-react";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { apiFetch, buildQueryString } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type {
  OutboxDeliveryShape,
  OutboxEventShape,
} from "@/modules/outbox/schemas";

export function OutboxConsole() {
  const { isGlobalAdmin, stores } = useSession();

  // Events tab state
  const [events, setEvents] = React.useState<OutboxEventShape[]>([]);
  const [eventsLoading, setEventsLoading] = React.useState(true);
  const [eventsError, setEventsError] = React.useState<unknown>(null);
  const [evStoreFilter, setEvStoreFilter] = React.useState("ALL");
  const [evTypeFilter, setEvTypeFilter] = React.useState("");
  const [evLimit, setEvLimit] = React.useState(25);
  const [evStack, setEvStack] = React.useState<Array<string | null>>([null]);
  const [evNext, setEvNext] = React.useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] =
    React.useState<OutboxEventShape | null>(null);

  // Deliveries tab state
  const [deliveries, setDeliveries] = React.useState<OutboxDeliveryShape[]>([]);
  const [delLoading, setDelLoading] = React.useState(true);
  const [delError, setDelError] = React.useState<unknown>(null);
  const [delStatusFilter, setDelStatusFilter] = React.useState("ALL");
  const [delLimit, setDelLimit] = React.useState(25);
  const [delStack, setDelStack] = React.useState<Array<string | null>>([null]);
  const [delNext, setDelNext] = React.useState<string | null>(null);

  const [replayingId, setReplayingId] = React.useState<string | null>(null);

  const storeMap = React.useMemo(
    () => new Map(stores.map((s) => [s.storeId, s.storeName])),
    [stores],
  );

  const loadEvents = React.useCallback(async () => {
    if (!isGlobalAdmin) {
      setEventsLoading(false);
      return;
    }
    setEventsLoading(true);
    setEventsError(null);
    try {
      const res = await apiFetch<{
        data: OutboxEventShape[];
        nextCursor: string | null;
      }>(
        `/api/v1/outbox/events${buildQueryString({
          limit: evLimit,
          cursor: evStack[evStack.length - 1] ?? undefined,
          storeId: evStoreFilter === "ALL" ? undefined : evStoreFilter,
          eventType: evTypeFilter.trim() || undefined,
        })}`,
      );
      setEvents(res.data);
      setEvNext(res.nextCursor);
    } catch (err) {
      setEventsError(err);
    } finally {
      setEventsLoading(false);
    }
  }, [isGlobalAdmin, evLimit, evStack, evStoreFilter, evTypeFilter]);

  const loadDeliveries = React.useCallback(async () => {
    if (!isGlobalAdmin) {
      setDelLoading(false);
      return;
    }
    setDelLoading(true);
    setDelError(null);
    try {
      const res = await apiFetch<{
        data: OutboxDeliveryShape[];
        nextCursor: string | null;
      }>(
        `/api/v1/outbox/deliveries${buildQueryString({
          limit: delLimit,
          cursor: delStack[delStack.length - 1] ?? undefined,
          status: delStatusFilter === "ALL" ? undefined : delStatusFilter,
        })}`,
      );
      setDeliveries(res.data);
      setDelNext(res.nextCursor);
    } catch (err) {
      setDelError(err);
    } finally {
      setDelLoading(false);
    }
  }, [isGlobalAdmin, delLimit, delStack, delStatusFilter]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void loadEvents();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadEvents]);

  React.useEffect(() => {
    const id = window.setTimeout(() => {
      void loadDeliveries();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadDeliveries]);

  if (!isGlobalAdmin) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <IconShieldLock />
          </EmptyMedia>
          <EmptyTitle>Administrator access required</EmptyTitle>
          <EmptyDescription>
            Outbox events and webhook deliveries are restricted to OWNER and
            ADMIN roles.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  async function replayEvent(eventId: string) {
    setReplayingId(eventId);
    try {
      await apiFetch(`/api/v1/outbox/events/${encodeURIComponent(eventId)}/replay`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      toast.add({
        type: "success",
        title: "Event replay queued",
      });
      await loadDeliveries();
    } catch (err) {
      setEventsError(err);
    } finally {
      setReplayingId(null);
    }
  }

  async function replayDelivery(deliveryId: string) {
    setReplayingId(deliveryId);
    try {
      await apiFetch(`/api/v1/outbox/deliveries/${deliveryId}/replay`, {
        method: "POST",
      });
      toast.add({
        type: "success",
        title: "Delivery replay attempted",
      });
      await loadDeliveries();
    } catch (err) {
      setDelError(err);
    } finally {
      setReplayingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Outbox & Webhook Deliveries"
        description="Transactional outbox event feed, delivery attempts, dead-letter queue, and manual replay."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "Outbox" },
        ]}
      />

      <Tabs defaultValue="events">
        <TabsList>
          <TabsTrigger value="events">Outbox Events</TabsTrigger>
          <TabsTrigger value="deliveries">Webhook Deliveries</TabsTrigger>
        </TabsList>

        <TabsContent value="events" className="flex flex-col gap-4 pt-4">
          <div className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-3">
            <Select
              value={evStoreFilter}
              onValueChange={(v) => {
                if (v) {
                  setEvStoreFilter(v);
                  setEvStack([null]);
                }
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ALL">All stores & global</SelectItem>
                  {stores.map((s) => (
                    <SelectItem key={s.storeId} value={s.storeId}>
                      {s.storeName}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <Input
              placeholder="Event type (e.g. reservation.created)"
              value={evTypeFilter}
              onChange={(e) => {
                setEvTypeFilter(e.target.value);
                setEvStack([null]);
              }}
              className="font-mono"
            />

            <Button
              type="button"
              variant="outline"
              onClick={() => void loadEvents()}
            >
              <IconRefresh data-icon="inline-start" />
              Refresh events
            </Button>
          </div>

          <ProblemAlert error={eventsError} />

          {eventsLoading ? (
            <DataTableSkeleton rows={5} columns={5} />
          ) : events.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <IconSend />
                </EmptyMedia>
                <EmptyTitle>No outbox events found</EmptyTitle>
                <EmptyDescription>
                  Domain events appear here in commit-safe publication_seq order.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Seq</TableHead>
                    <TableHead>Event Type</TableHead>
                    <TableHead>Store</TableHead>
                    <TableHead>Occurred</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {events.map((ev) => (
                    <TableRow key={ev.id}>
                      <TableCell className="font-mono text-xs tabular-nums">
                        #{ev.publicationSeq}
                      </TableCell>
                      <TableCell className="font-mono text-xs font-semibold">
                        {ev.eventType}
                      </TableCell>
                      <TableCell className="text-sm">
                        {ev.storeId
                          ? (storeMap.get(ev.storeId) ?? ev.storeId.slice(0, 8))
                          : "Global"}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDateTime(ev.occurredAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => setSelectedEvent(ev)}
                          >
                            Payload
                          </Button>
                          <Button
                            size="xs"
                            variant="secondary"
                            disabled={replayingId === ev.id}
                            onClick={() => void replayEvent(ev.id)}
                          >
                            Replay
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <CursorPagination
                hasPrev={evStack.length > 1}
                hasNext={Boolean(evNext)}
                onFirst={() => setEvStack([null])}
                onPrev={() => setEvStack((s) => (s.length > 1 ? s.slice(0, -1) : s))}
                onNext={() => {
                  if (evNext) setEvStack((s) => [...s, evNext]);
                }}
                limit={evLimit}
                onLimitChange={(next) => {
                  setEvLimit(next);
                  setEvStack([null]);
                }}
                itemCount={events.length}
                loading={eventsLoading}
              />
            </div>
          )}
        </TabsContent>

        <TabsContent value="deliveries" className="flex flex-col gap-4 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
            <Select
              value={delStatusFilter}
              onValueChange={(v) => {
                if (v) {
                  setDelStatusFilter(v);
                  setDelStack([null]);
                }
              }}
            >
              <SelectTrigger className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ALL">All statuses</SelectItem>
                  <SelectItem value="PENDING">PENDING</SelectItem>
                  <SelectItem value="DELIVERED">DELIVERED</SelectItem>
                  <SelectItem value="FAILED">FAILED</SelectItem>
                  <SelectItem value="DEAD_LETTER">DEAD_LETTER</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>

            <Button
              type="button"
              variant="outline"
              onClick={() => void loadDeliveries()}
            >
              <IconRefresh data-icon="inline-start" />
              Refresh deliveries
            </Button>
          </div>

          <ProblemAlert error={delError} />

          {delLoading ? (
            <DataTableSkeleton rows={5} columns={5} />
          ) : deliveries.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>No webhook deliveries</EmptyTitle>
                <EmptyDescription>
                  Deliveries are created when active webhook endpoints subscribe
                  to emitted events.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Status</TableHead>
                    <TableHead>Event ID</TableHead>
                    <TableHead className="text-right">Attempt</TableHead>
                    <TableHead>HTTP / Error</TableHead>
                    <TableHead>Updated</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deliveries.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell>
                        <StatusBadge status={d.status} />
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {d.eventId}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {d.attempt}
                      </TableCell>
                      <TableCell className="max-w-xs truncate font-mono text-xs text-muted-foreground">
                        {d.responseStatus ? `HTTP ${d.responseStatus}` : ""}{" "}
                        {d.error ?? (d.responseStatus ? "" : "—")}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDateTime(d.updatedAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={replayingId === d.id}
                          onClick={() => void replayDelivery(d.id)}
                        >
                          Replay
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <CursorPagination
                hasPrev={delStack.length > 1}
                hasNext={Boolean(delNext)}
                onFirst={() => setDelStack([null])}
                onPrev={() => setDelStack((s) => (s.length > 1 ? s.slice(0, -1) : s))}
                onNext={() => {
                  if (delNext) setDelStack((s) => [...s, delNext]);
                }}
                limit={delLimit}
                onLimitChange={(next) => {
                  setDelLimit(next);
                  setDelStack([null]);
                }}
                itemCount={deliveries.length}
                loading={delLoading}
              />
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Sheet
        open={Boolean(selectedEvent)}
        onOpenChange={(o) => !o && setSelectedEvent(null)}
      >
        <SheetContent className="overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle className="font-mono">
              {selectedEvent?.eventType ?? "Outbox event"}
            </SheetTitle>
            <SheetDescription>
              Event ID: {selectedEvent?.id}
            </SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-6">
            {selectedEvent ? (
              <JsonViewer title="Event payload" data={selectedEvent.payload} />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
