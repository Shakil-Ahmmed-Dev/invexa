import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { integrationClients, webhookEndpoints } from "@/db/schema";
import { generateWebhookSecret } from "@/lib/signature";
import { lockIntegrationClient } from "@/modules/integrations/clients";
import { recordAudit, type Actor } from "@/server/audit";
import { getDb, type Executor } from "@/server/db";
import { mapWriteError } from "@/server/db-errors";
import { AppError, ProblemCode } from "@/server/errors";
import {
  WebhookEndpointCreatedDto,
  WebhookSecretRotatedDto,
  type WebhookEndpointCreateInput,
  type WebhookEndpointShape,
  type WebhookEndpointUpdateInput,
} from "./schemas";

type WebhookRow = typeof webhookEndpoints.$inferSelect;

export function toWebhookDto(row: WebhookRow): WebhookEndpointShape {
  return {
    id: row.id,
    clientId: row.clientId,
    url: row.url,
    isActive: row.isActive,
    hasPreviousSecret: row.previousSigningSecret !== null,
    secretRotatedAt: row.secretRotatedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function webhookNotFound(webhookId: string): AppError {
  return new AppError(
    404,
    ProblemCode.NOT_FOUND,
    "Webhook endpoint not found",
    `No webhook endpoint exists with id "${webhookId}" for this integration client.`,
  );
}

function assertClientNotArchived(status: string): void {
  if (status === "ARCHIVED") {
    throw new AppError(
      409,
      ProblemCode.INTEGRATION_CLIENT_ARCHIVED,
      "Integration client archived",
      "Archived integration clients cannot manage webhook endpoints.",
    );
  }
}

export function validateWebhookUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError(
      422,
      ProblemCode.INVALID_WEBHOOK_URL,
      "Invalid webhook URL",
      "Webhook URL must be a valid absolute URL.",
    );
  }

  const allowHttp = process.env.NODE_ENV !== "production";
  const allowedProtocols = allowHttp ? ["https:", "http:"] : ["https:"];

  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new AppError(
      422,
      ProblemCode.INVALID_WEBHOOK_URL,
      "Invalid webhook URL",
      allowHttp
        ? "Webhook URL must use https:// or http://."
        : "Webhook URL must use https:// in production.",
    );
  }

  if (parsed.username || parsed.password) {
    throw new AppError(
      422,
      ProblemCode.INVALID_WEBHOOK_URL,
      "Invalid webhook URL",
      "Webhook URL must not include embedded credentials.",
    );
  }

  return parsed.toString();
}

async function assertClientExists(executor: Executor, clientId: string): Promise<void> {
  const [client] = await executor
    .select({ id: integrationClients.id })
    .from(integrationClients)
    .where(eq(integrationClients.id, clientId))
    .limit(1);
  if (!client) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Integration client not found",
      `No integration client exists with id "${clientId}".`,
    );
  }
}

export async function listWebhookEndpoints(
  clientId: string,
): Promise<{ data: WebhookEndpointShape[] }> {
  const db = getDb();
  await assertClientExists(db, clientId);
  const rows = await db
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.clientId, clientId))
    .orderBy(desc(webhookEndpoints.createdAt), desc(webhookEndpoints.id));

  return { data: rows.map(toWebhookDto) };
}

export async function getWebhookEndpoint(
  clientId: string,
  webhookId: string,
): Promise<WebhookEndpointShape> {
  const db = getDb();
  await assertClientExists(db, clientId);
  const [row] = await db
    .select()
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.id, webhookId),
        eq(webhookEndpoints.clientId, clientId),
      ),
    )
    .limit(1);
  if (!row) throw webhookNotFound(webhookId);
  return toWebhookDto(row);
}

export async function createWebhookEndpoint(
  actor: Actor,
  clientId: string,
  input: WebhookEndpointCreateInput,
): Promise<z.infer<typeof WebhookEndpointCreatedDto>> {
  const url = validateWebhookUrl(input.url);
  const signingSecret = generateWebhookSecret();

  try {
    return await getDb().transaction(async (tx) => {
      const client = await lockIntegrationClient(tx, clientId, "share");
      assertClientNotArchived(client.status);

      const [created] = await tx
        .insert(webhookEndpoints)
        .values({
          clientId,
          url,
          isActive: input.isActive,
          signingSecret,
        })
        .returning();

      const dto = toWebhookDto(created!);
      await recordAudit(tx, actor, {
        action: "webhook.created",
        entityType: "webhook_endpoint",
        entityId: dto.id,
        after: dto,
      });

      return { webhook: dto, signingSecret };
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    mapWriteError(error, {
      conflictDetail:
        "An active webhook endpoint already exists for this integration client.",
    });
  }
}

export async function updateWebhookEndpoint(
  actor: Actor,
  clientId: string,
  webhookId: string,
  input: WebhookEndpointUpdateInput,
): Promise<WebhookEndpointShape> {
  const validatedUrl = input.url !== undefined ? validateWebhookUrl(input.url) : undefined;

  try {
    return await getDb().transaction(async (tx) => {
      const client = await lockIntegrationClient(tx, clientId, "share");
      assertClientNotArchived(client.status);

      const [existing] = await tx
        .select()
        .from(webhookEndpoints)
        .where(
          and(
            eq(webhookEndpoints.id, webhookId),
            eq(webhookEndpoints.clientId, clientId),
          ),
        )
        .for("update");
      if (!existing) throw webhookNotFound(webhookId);

      const now = new Date();
      const [updated] = await tx
        .update(webhookEndpoints)
        .set({
          ...(validatedUrl !== undefined ? { url: validatedUrl } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          updatedAt: now,
        })
        .where(eq(webhookEndpoints.id, webhookId))
        .returning();

      const beforeDto = toWebhookDto(existing);
      const afterDto = toWebhookDto(updated!);

      await recordAudit(tx, actor, {
        action: "webhook.updated",
        entityType: "webhook_endpoint",
        entityId: webhookId,
        before: beforeDto,
        after: afterDto,
      });

      return afterDto;
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    mapWriteError(error, {
      conflictDetail:
        "An active webhook endpoint already exists for this integration client.",
    });
  }
}

export async function rotateWebhookSecret(
  actor: Actor,
  clientId: string,
  webhookId: string,
): Promise<z.infer<typeof WebhookSecretRotatedDto>> {
  const nextSecret = generateWebhookSecret();

  return getDb().transaction(async (tx) => {
    const client = await lockIntegrationClient(tx, clientId, "share");
    assertClientNotArchived(client.status);

    const [existing] = await tx
      .select()
      .from(webhookEndpoints)
      .where(
        and(
          eq(webhookEndpoints.id, webhookId),
          eq(webhookEndpoints.clientId, clientId),
        ),
      )
      .for("update");
    if (!existing) throw webhookNotFound(webhookId);

    const now = new Date();
    const [updated] = await tx
      .update(webhookEndpoints)
      .set({
        previousSigningSecret: existing.signingSecret,
        signingSecret: nextSecret,
        secretRotatedAt: now,
        updatedAt: now,
      })
      .where(eq(webhookEndpoints.id, webhookId))
      .returning();

    const beforeDto = toWebhookDto(existing);
    const afterDto = toWebhookDto(updated!);

    await recordAudit(tx, actor, {
      action: "webhook.secret_rotated",
      entityType: "webhook_endpoint",
      entityId: webhookId,
      before: beforeDto,
      after: afterDto,
    });

    return { webhook: afterDto, signingSecret: nextSecret };
  });
}

export async function deactivateWebhookEndpoint(
  actor: Actor,
  clientId: string,
  webhookId: string,
): Promise<void> {
  await getDb().transaction(async (tx) => {
    await lockIntegrationClient(tx, clientId, "share");

    const [existing] = await tx
      .select()
      .from(webhookEndpoints)
      .where(
        and(
          eq(webhookEndpoints.id, webhookId),
          eq(webhookEndpoints.clientId, clientId),
        ),
      )
      .for("update");
    if (!existing) throw webhookNotFound(webhookId);

    if (!existing.isActive) return;

    const now = new Date();
    const [updated] = await tx
      .update(webhookEndpoints)
      .set({ isActive: false, updatedAt: now })
      .where(eq(webhookEndpoints.id, webhookId))
      .returning();

    await recordAudit(tx, actor, {
      action: "webhook.deactivated",
      entityType: "webhook_endpoint",
      entityId: webhookId,
      before: toWebhookDto(existing),
      after: toWebhookDto(updated!),
    });
  });
}
