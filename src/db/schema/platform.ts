import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { idempotencyStatus, integrationStatus, reservationPolicy, storeRole, storeStatus } from "./enums";
import { uuidV7PrimaryKey } from "./ids";

export const stores = pgTable("stores", {
  id: uuidV7PrimaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  status: storeStatus("status").notNull().default("ACTIVE"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  archivedBy: text("archived_by").references(() => user.id, { onDelete: "restrict" }),
});

export const storeSettings = pgTable("store_settings", {
  storeId: uuid("store_id")
    .primaryKey()
    .references(() => stores.id, { onDelete: "restrict" }),
  reservationPolicyType: reservationPolicy("reservation_policy_type").notNull().default("MANUAL"),
  automaticReservationTtlSeconds: integer("automatic_reservation_ttl_seconds")
    .notNull()
    .default(3600),
  currencyCode: text("currency_code").notNull().default("BDT"),
  timezone: text("timezone").notNull().default("Asia/Dhaka"),
  stockCacheDurationSeconds: integer("stock_cache_duration_seconds").notNull().default(60),
  webhookRetryConfig: jsonb("webhook_retry_config").$type<Record<string, unknown>>(),
  reconciliationConfig: jsonb("reconciliation_config").$type<Record<string, unknown>>(),
  extras: jsonb("extras").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const userStoreAccess = pgTable(
  "user_store_access",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    role: storeRole("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.storeId] })],
);

export const integrationClients = pgTable("integration_clients", {
  id: uuidV7PrimaryKey(),
  storeId: uuid("store_id")
    .notNull()
    .unique()
    .references(() => stores.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  erpKey: text("erp_key").notNull(),
  status: integrationStatus("status").notNull().default("ACTIVE"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
});

export const integrationCredentials = pgTable(
  "integration_credentials",
  {
    id: uuidV7PrimaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => integrationClients.id, { onDelete: "restrict" }),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    scopes: text("scopes").array().notNull().default(sql`ARRAY[]::text[]`),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("integration_credentials_prefix_unique").on(t.keyPrefix)],
);

export const webhookEndpoints = pgTable(
  "webhook_endpoints",
  {
    id: uuidV7PrimaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => integrationClients.id, { onDelete: "restrict" }),
    url: text("url").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    signingSecret: text("signing_secret").notNull(),
    previousSigningSecret: text("previous_signing_secret"),
    secretRotatedAt: timestamp("secret_rotated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("webhook_endpoints_one_active_per_client")
      .on(t.clientId)
      .where(sql`${t.isActive} = true`),
  ],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    credentialId: uuid("credential_id")
      .notNull()
      .references(() => integrationCredentials.id, { onDelete: "restrict" }),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    status: idempotencyStatus("status").notNull().default("IN_PROGRESS"),
    responseStatus: integer("response_status"),
    responseBody: jsonb("response_body").$type<Record<string, unknown>>(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.credentialId, t.idempotencyKey] })],
);

export const rateLimitCounters = pgTable(
  "rate_limit_counters",
  {
    identityType: text("identity_type").notNull(),
    identityId: text("identity_id").notNull(),
    bucket: text("bucket").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.identityType, t.identityId, t.bucket, t.windowStart] }),
    index("rate_limit_counters_window_idx").on(t.windowStart),
  ],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuidV7PrimaryKey(),
    actorType: text("actor_type").notNull(),
    actorId: text("actor_id"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before").$type<Record<string, unknown>>(),
    after: jsonb("after").$type<Record<string, unknown>>(),
    requestId: text("request_id"),
    ip: text("ip"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_log_entity_idx").on(t.entityType, t.entityId, t.createdAt)],
);
