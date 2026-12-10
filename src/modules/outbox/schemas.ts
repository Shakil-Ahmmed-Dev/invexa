import { z } from "zod";
import { paginationQuery } from "@/server/pagination";

/**
 * Zod contracts for webhook endpoints, transactional outbox events, pull feed,
 * deliveries, and replay.
 */

export const DeliveryStatusSchema = z.enum([
  "PENDING",
  "DELIVERED",
  "FAILED",
  "DEAD_LETTER",
]);

/* -------------------------------------------------------------------------- */
/* Webhook Endpoints                                                          */
/* -------------------------------------------------------------------------- */

export const WebhookEndpointDto = z
  .object({
    id: z.uuid(),
    clientId: z.uuid(),
    url: z.string(),
    isActive: z.boolean(),
    hasPreviousSecret: z.boolean(),
    secretRotatedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "WebhookEndpoint" });

export const WebhookEndpointList = z
  .object({
    data: z.array(WebhookEndpointDto),
  })
  .meta({ id: "WebhookEndpointList" });

export const WebhookEndpointCreate = z
  .object({
    url: z.string().trim().min(1).max(2048),
    isActive: z.boolean().default(true),
  })
  .strict()
  .meta({ id: "WebhookEndpointCreate" });

export const WebhookEndpointCreatedDto = z
  .object({
    webhook: WebhookEndpointDto,
    signingSecret: z.string(),
  })
  .meta({ id: "WebhookEndpointCreated" });

export const WebhookEndpointUpdate = z
  .object({
    url: z.string().trim().min(1).max(2048).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.url !== undefined || v.isActive !== undefined, {
    message: "At least one field (url or isActive) must be provided.",
  })
  .meta({ id: "WebhookEndpointUpdate" });

export const WebhookSecretRotatedDto = z
  .object({
    webhook: WebhookEndpointDto,
    signingSecret: z.string(),
  })
  .meta({ id: "WebhookSecretRotated" });

/* -------------------------------------------------------------------------- */
/* Outbox Events & Pull Feed                                                  */
/* -------------------------------------------------------------------------- */

export const OutboxEventDto = z
  .object({
    id: z.string(),
    publicationSeq: z.number().int(),
    eventType: z.string(),
    version: z.number().int(),
    occurredAt: z.iso.datetime(),
    storeId: z.uuid().nullable(),
    payload: z.record(z.string(), z.unknown()),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "OutboxEvent" });

export const OutboxEventFeedQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().min(1).optional(),
    eventType: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export const AdminOutboxEventFeedQuery = OutboxEventFeedQuery.extend({
  storeId: z.uuid().optional(),
}).strict();

export const OutboxEventFeedPage = z
  .object({
    data: z.array(OutboxEventDto),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
  })
  .meta({ id: "OutboxEventFeedPage" });

/* -------------------------------------------------------------------------- */
/* Outbox Deliveries & Replay                                                 */
/* -------------------------------------------------------------------------- */

export const OutboxDeliveryDto = z
  .object({
    id: z.uuid(),
    eventId: z.string(),
    endpointId: z.uuid(),
    clientId: z.uuid(),
    attempt: z.number().int(),
    status: DeliveryStatusSchema,
    nextAttemptAt: z.iso.datetime(),
    responseStatus: z.number().int().nullable(),
    error: z.string().nullable(),
    leasedUntil: z.iso.datetime().nullable(),
    deadLetteredAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "OutboxDelivery" });

export const OutboxDeliveryListQuery = z
  .object({
    ...paginationQuery,
    status: DeliveryStatusSchema.optional(),
    clientId: z.uuid().optional(),
    eventId: z.string().trim().min(1).max(128).optional(),
    endpointId: z.uuid().optional(),
  })
  .strict();

export const OutboxDeliveryPage = z
  .object({
    data: z.array(OutboxDeliveryDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "OutboxDeliveryPage" });

export const OutboxEventReplayInput = z
  .object({
    clientId: z.uuid().optional(),
  })
  .strict()
  .meta({ id: "OutboxEventReplayInput" });

export const OutboxEventReplayResult = z
  .object({
    eventId: z.string(),
    deliveries: z.array(OutboxDeliveryDto),
  })
  .meta({ id: "OutboxEventReplayResult" });

export type WebhookEndpointShape = z.infer<typeof WebhookEndpointDto>;
export type WebhookEndpointCreateInput = z.infer<typeof WebhookEndpointCreate>;
export type WebhookEndpointUpdateInput = z.infer<typeof WebhookEndpointUpdate>;
export type OutboxEventShape = z.infer<typeof OutboxEventDto>;
export type OutboxDeliveryShape = z.infer<typeof OutboxDeliveryDto>;
