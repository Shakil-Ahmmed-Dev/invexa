import { sql } from "drizzle-orm";
import {
  bigserial,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { deliveryStatus } from "./enums";
import { uuidV7PrimaryKey } from "./ids";
import { integrationClients, stores, webhookEndpoints } from "./platform";

/**
 * Durable transactional outbox. Rows are immutable domain events. Delivery
 * state lives in outbox_deliveries so an event can be replayed without
 * mutating the event record.
 */
export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: text("id").primaryKey(),
    publicationSeq: bigserial("publication_seq", { mode: "number" }).notNull().unique(),
    eventType: text("event_type").notNull(),
    version: integer("version").notNull().default(1),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    storeId: uuid("store_id").references(() => stores.id, { onDelete: "restrict" }),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("outbox_events_store_seq_idx").on(t.storeId, t.publicationSeq)],
);

export const outboxDeliveries = pgTable(
  "outbox_deliveries",
  {
    id: uuidV7PrimaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => outboxEvents.id, { onDelete: "restrict" }),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: "restrict" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => integrationClients.id, { onDelete: "restrict" }),
    attempt: integer("attempt").notNull().default(1),
    status: deliveryStatus("status").notNull().default("PENDING"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    responseStatus: integer("response_status"),
    error: text("error"),
    leasedUntil: timestamp("leased_until", { withTimezone: true }),
    deadLetteredAt: timestamp("dead_lettered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("outbox_deliveries_event_endpoint_attempt_unique").on(
      t.eventId,
      t.endpointId,
      t.attempt,
    ),
    index("outbox_deliveries_pending_idx")
      .on(t.status, t.nextAttemptAt)
      .where(sql`${t.status} IN ('PENDING','FAILED')`),
  ],
);


