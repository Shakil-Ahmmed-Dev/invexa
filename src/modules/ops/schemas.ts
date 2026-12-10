import { z } from "zod";
import { paginationQuery } from "@/server/pagination";

export const OpsAlertSeverity = z.enum(["warning", "critical"]);

export const OpsAlertDto = z
  .object({
    code: z.string(),
    severity: OpsAlertSeverity,
    message: z.string(),
    value: z.number(),
    threshold: z.number(),
  })
  .meta({ id: "OpsAlert" });

export const OpsMetricsDto = z
  .object({
    status: z.enum(["ok", "degraded", "critical"]),
    collectedAt: z.iso.datetime(),
    database: z.object({
      reachable: z.boolean(),
      queryLatencyMs: z.number().int().nonnegative(),
    }),
    outbox: z.object({
      pendingCount: z.number().int().nonnegative(),
      dueNowCount: z.number().int().nonnegative(),
      deadLetterCount: z.number().int().nonnegative(),
      oldestPendingAgeSeconds: z.number().int().nonnegative().nullable(),
    }),
    reservations: z.object({
      openCount: z.number().int().nonnegative(),
      overdueCount: z.number().int().nonnegative(),
    }),
    inventory: z.object({
      totalPools: z.number().int().nonnegative(),
      centralPools: z.number().int().nonnegative(),
      warehousePools: z.number().int().nonnegative(),
      activeWarehouses: z.number().int().nonnegative(),
      activeStores: z.number().int().nonnegative(),
    }),
    integrations: z.object({
      activeClients: z.number().int().nonnegative(),
      activeCredentials: z.number().int().nonnegative(),
      expiringCredentials24h: z.number().int().nonnegative(),
      activeWebhookEndpoints: z.number().int().nonnegative(),
      idempotencyKeysActive: z.number().int().nonnegative(),
      idempotencyKeysExpired: z.number().int().nonnegative(),
      rateLimitHitsLastHour: z.number().int().nonnegative(),
    }),
    alerts: z.array(OpsAlertDto),
  })
  .meta({ id: "OpsMetrics" });

export type OpsAlertDtoShape = z.infer<typeof OpsAlertDto>;
export type OpsMetricsDtoShape = z.infer<typeof OpsMetricsDto>;

export const AuditLogDto = z
  .object({
    id: z.uuid(),
    actorType: z.string(),
    actorId: z.string().nullable(),
    action: z.string(),
    entityType: z.string(),
    entityId: z.string().nullable(),
    before: z.record(z.string(), z.unknown()).nullable(),
    after: z.record(z.string(), z.unknown()).nullable(),
    requestId: z.string().nullable(),
    ip: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "AuditLog" });

export const AuditLogListQuery = z
  .object({
    ...paginationQuery,
    actorType: z.enum(["USER", "INTEGRATION", "SYSTEM"]).optional(),
    actorId: z.string().min(1).max(255).optional(),
    action: z.string().min(1).max(255).optional(),
    entityType: z.string().min(1).max(255).optional(),
    entityId: z.string().min(1).max(255).optional(),
    requestId: z.string().min(1).max(255).optional(),
  })
  .strict();

export type AuditLogListQueryInput = z.infer<typeof AuditLogListQuery>;

export const AuditLogPage = z
  .object({
    data: z.array(AuditLogDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "AuditLogPage" });
