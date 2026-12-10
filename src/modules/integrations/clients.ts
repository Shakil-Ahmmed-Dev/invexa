import { and, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  integrationClients,
  integrationCredentials,
  stores,
  webhookEndpoints,
} from "@/db/schema";
import { recordAudit, type Actor } from "@/server/audit";
import { getDb, type Executor } from "@/server/db";
import { mapWriteError } from "@/server/db-errors";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  IntegrationClientListQuery,
  type IntegrationClientCreateInput,
  type IntegrationClientDetailShape,
  type IntegrationClientDtoShape,
  type IntegrationClientUpdateInput,
  type IntegrationCredentialDtoShape,
  type IntegrationScope,
} from "./schemas";

type ClientRow = typeof integrationClients.$inferSelect;
type CredentialRow = typeof integrationCredentials.$inferSelect;

export function toClientDto(row: ClientRow): IntegrationClientDtoShape {
  return {
    id: row.id,
    storeId: row.storeId,
    name: row.name,
    erpKey: row.erpKey,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

export function toCredentialDto(row: CredentialRow): IntegrationCredentialDtoShape {
  return {
    id: row.id,
    clientId: row.clientId,
    keyPrefix: row.keyPrefix,
    scopes: row.scopes as IntegrationScope[],
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function clientNotFound(clientId: string): AppError {
  return new AppError(
    404,
    ProblemCode.NOT_FOUND,
    "Integration client not found",
    `No integration client exists with id "${clientId}".`,
  );
}

export async function lockIntegrationClient(
  tx: Executor,
  clientId: string,
  mode: "update" | "share" = "update",
): Promise<ClientRow> {
  const [row] = await tx
    .select()
    .from(integrationClients)
    .where(eq(integrationClients.id, clientId))
    .for(mode);
  if (!row) throw clientNotFound(clientId);
  return row;
}

export async function listIntegrationClients(
  query: z.infer<typeof IntegrationClientListQuery>,
): Promise<{ data: IntegrationClientDtoShape[]; nextCursor: string | null }> {
  const conditions: SQL[] = [];
  if (query.status) conditions.push(eq(integrationClients.status, query.status));
  if (query.storeId) conditions.push(eq(integrationClients.storeId, query.storeId));
  if (query.erpKey) conditions.push(eq(integrationClients.erpKey, query.erpKey));
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${integrationClients.createdAt}, ${integrationClients.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await getDb()
    .select()
    .from(integrationClients)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(integrationClients.createdAt), desc(integrationClients.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map(toClientDto),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

export async function getIntegrationClient(
  clientId: string,
): Promise<IntegrationClientDetailShape> {
  const db = getDb();
  const [client] = await db
    .select()
    .from(integrationClients)
    .where(eq(integrationClients.id, clientId))
    .limit(1);
  if (!client) throw clientNotFound(clientId);

  const credentials = await db
    .select()
    .from(integrationCredentials)
    .where(eq(integrationCredentials.clientId, clientId))
    .orderBy(
      desc(integrationCredentials.createdAt),
      desc(integrationCredentials.id),
    );

  return {
    ...toClientDto(client),
    credentials: credentials.map(toCredentialDto),
  };
}

export async function createIntegrationClient(
  actor: Actor,
  input: IntegrationClientCreateInput,
): Promise<IntegrationClientDetailShape> {
  try {
    return await getDb().transaction(async (tx) => {
      const [store] = await tx
        .select({ id: stores.id, status: stores.status })
        .from(stores)
        .where(eq(stores.id, input.storeId))
        .for("share");

      if (!store) {
        throw new AppError(
          404,
          ProblemCode.NOT_FOUND,
          "Store not found",
          `No store exists with id "${input.storeId}".`,
        );
      }
      if (store.status === "ARCHIVED") {
        throw new AppError(
          409,
          ProblemCode.STORE_ARCHIVED,
          "Store archived",
          "Cannot create an integration client for an archived store.",
        );
      }

      const [client] = await tx
        .insert(integrationClients)
        .values({
          storeId: input.storeId,
          name: input.name,
          erpKey: input.erpKey,
        })
        .returning();

      const dto = toClientDto(client!);
      await recordAudit(tx, actor, {
        action: "integration_client.created",
        entityType: "integration_client",
        entityId: client!.id,
        after: dto,
      });

      return { ...dto, credentials: [] };
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    mapWriteError(error, {
      conflictDetail: "An integration client already exists for this store.",
    });
  }
}

export async function updateIntegrationClient(
  actor: Actor,
  clientId: string,
  input: IntegrationClientUpdateInput,
): Promise<IntegrationClientDetailShape> {
  return getDb().transaction(async (tx) => {
    const existing = await lockIntegrationClient(tx, clientId, "update");
    if (existing.status === "ARCHIVED" && input.status !== "ACTIVE") {
      throw new AppError(
        409,
        ProblemCode.INTEGRATION_CLIENT_ARCHIVED,
        "Integration client archived",
        "Archived integration clients cannot be modified unless reactivating to ACTIVE.",
      );
    }

    const now = new Date();
    const patch: Partial<typeof integrationClients.$inferInsert> = {
      updatedAt: now,
    };
    if (input.name !== undefined) patch.name = input.name;
    if (input.erpKey !== undefined) patch.erpKey = input.erpKey;
    if (input.status !== undefined) {
      patch.status = input.status;
      if (input.status === "ARCHIVED" && existing.status !== "ARCHIVED") {
        patch.archivedAt = now;
      } else if (existing.status === "ARCHIVED" && input.status === "ACTIVE") {
        patch.archivedAt = null;
      }
    }

    const [updated] = await tx
      .update(integrationClients)
      .set(patch)
      .where(eq(integrationClients.id, clientId))
      .returning();

    if (input.status === "ARCHIVED" && existing.status !== "ARCHIVED") {
      await tx
        .update(integrationCredentials)
        .set({ revokedAt: now })
        .where(
          and(
            eq(integrationCredentials.clientId, clientId),
            isNull(integrationCredentials.revokedAt),
          ),
        );
      await tx
        .update(webhookEndpoints)
        .set({ isActive: false, updatedAt: now })
        .where(
          and(
            eq(webhookEndpoints.clientId, clientId),
            eq(webhookEndpoints.isActive, true),
          ),
        );
    }

    const beforeDto = toClientDto(existing);
    const afterDto = toClientDto(updated!);

    await recordAudit(tx, actor, {
      action:
        input.status === "ARCHIVED" && existing.status !== "ARCHIVED"
          ? "integration_client.archived"
          : "integration_client.updated",
      entityType: "integration_client",
      entityId: clientId,
      before: beforeDto,
      after: afterDto,
    });

    const credentials = await tx
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.clientId, clientId))
      .orderBy(
        desc(integrationCredentials.createdAt),
        desc(integrationCredentials.id),
      );

    return {
      ...afterDto,
      credentials: credentials.map(toCredentialDto),
    };
  });
}
