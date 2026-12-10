import { and, desc, eq, isNull } from "drizzle-orm";
import {
  integrationClients,
  integrationCredentials,
  stores,
} from "@/db/schema";
import { recordAudit, type Actor } from "@/server/audit";
import { getDb } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import {
  lockIntegrationClient,
  toClientDto,
  toCredentialDto,
} from "./clients";
import { generateApiKey, parseApiKey, verifyApiKeyHash } from "./keys";
import type {
  IntegrationClientDtoShape,
  IntegrationCredentialCreateInput,
  IntegrationCredentialDtoShape,
  IntegrationCredentialRotateInput,
  IntegrationScope,
} from "./schemas";

function parseFutureExpiry(
  expiresAt: string | null | undefined,
  now: Date,
): Date | null {
  if (expiresAt === undefined || expiresAt === null) return null;
  const parsed = new Date(expiresAt);
  if (Number.isNaN(parsed.getTime()) || parsed <= now) {
    throw new AppError(
      422,
      ProblemCode.VALIDATION_FAILED,
      "Invalid expiration timestamp",
      "expiresAt must be a valid future ISO-8601 datetime.",
    );
  }
  return parsed;
}

function normalizeScopes(scopes: readonly IntegrationScope[]): IntegrationScope[] {
  return [...new Set(scopes)].sort() as IntegrationScope[];
}

export async function listIntegrationCredentials(
  clientId: string,
  options: { includeRevoked?: boolean } = {},
): Promise<{ data: IntegrationCredentialDtoShape[] }> {
  const db = getDb();
  const [client] = await db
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

  const whereClause = options.includeRevoked
    ? eq(integrationCredentials.clientId, clientId)
    : and(
        eq(integrationCredentials.clientId, clientId),
        isNull(integrationCredentials.revokedAt),
      );

  const rows = await db
    .select()
    .from(integrationCredentials)
    .where(whereClause)
    .orderBy(
      desc(integrationCredentials.createdAt),
      desc(integrationCredentials.id),
    );

  return { data: rows.map(toCredentialDto) };
}

export async function createIntegrationCredential(
  actor: Actor,
  clientId: string,
  input: IntegrationCredentialCreateInput,
): Promise<{ credential: IntegrationCredentialDtoShape; apiKey: string }> {
  return getDb().transaction(async (tx) => {
    const client = await lockIntegrationClient(tx, clientId, "share");
    if (client.status !== "ACTIVE") {
      throw new AppError(
        409,
        ProblemCode.INTEGRATION_CLIENT_INACTIVE,
        "Integration client inactive",
        "Credentials can only be issued for ACTIVE integration clients.",
      );
    }

    const [store] = await tx
      .select({ id: stores.id, status: stores.status })
      .from(stores)
      .where(eq(stores.id, client.storeId))
      .for("share");

    if (!store || store.status === "ARCHIVED") {
      throw new AppError(
        409,
        ProblemCode.STORE_ARCHIVED,
        "Store archived",
        "Cannot issue credentials for an archived store.",
      );
    }

    const now = new Date();
    const expiresAt = parseFutureExpiry(input.expiresAt, now);
    const scopes = normalizeScopes(input.scopes);
    const { apiKey, keyPrefix, keyHash } = generateApiKey();

    const [created] = await tx
      .insert(integrationCredentials)
      .values({
        clientId,
        keyPrefix,
        keyHash,
        scopes,
        expiresAt,
      })
      .returning();

    const dto = toCredentialDto(created!);
    await recordAudit(tx, actor, {
      action: "integration_credential.created",
      entityType: "integration_credential",
      entityId: created!.id,
      after: dto,
    });

    return { credential: dto, apiKey };
  });
}

export async function rotateIntegrationCredential(
  actor: Actor,
  clientId: string,
  credentialId: string,
  input: IntegrationCredentialRotateInput,
): Promise<{
  credential: IntegrationCredentialDtoShape;
  previousCredential: IntegrationCredentialDtoShape;
  apiKey: string;
}> {
  return getDb().transaction(async (tx) => {
    const client = await lockIntegrationClient(tx, clientId, "share");
    if (client.status !== "ACTIVE") {
      throw new AppError(
        409,
        ProblemCode.INTEGRATION_CLIENT_INACTIVE,
        "Integration client inactive",
        "Credentials can only be rotated for ACTIVE integration clients.",
      );
    }

    const [store] = await tx
      .select({ id: stores.id, status: stores.status })
      .from(stores)
      .where(eq(stores.id, client.storeId))
      .for("share");

    if (!store || store.status === "ARCHIVED") {
      throw new AppError(
        409,
        ProblemCode.STORE_ARCHIVED,
        "Store archived",
        "Cannot rotate credentials for an archived store.",
      );
    }

    const [oldCred] = await tx
      .select()
      .from(integrationCredentials)
      .where(
        and(
          eq(integrationCredentials.id, credentialId),
          eq(integrationCredentials.clientId, clientId),
        ),
      )
      .for("update");

    if (!oldCred) {
      throw new AppError(
        404,
        ProblemCode.NOT_FOUND,
        "Integration credential not found",
        `No credential exists with id "${credentialId}" for this client.`,
      );
    }

    if (oldCred.revokedAt !== null) {
      throw new AppError(
        409,
        ProblemCode.CREDENTIAL_REVOKED,
        "Credential revoked",
        "Revoked credentials cannot be rotated.",
      );
    }

    const now = new Date();
    if (oldCred.expiresAt !== null && oldCred.expiresAt <= now) {
      throw new AppError(
        409,
        ProblemCode.CREDENTIAL_EXPIRED,
        "Credential expired",
        "Expired credentials cannot be rotated.",
      );
    }

    const newExpiresAt = parseFutureExpiry(input.expiresAt, now);
    const scopes = normalizeScopes(
      input.scopes ?? (oldCred.scopes as IntegrationScope[]),
    );
    const { apiKey, keyPrefix, keyHash } = generateApiKey();

    const [created] = await tx
      .insert(integrationCredentials)
      .values({
        clientId,
        keyPrefix,
        keyHash,
        scopes,
        expiresAt: newExpiresAt,
      })
      .returning();

    const oldPatch: Partial<typeof integrationCredentials.$inferInsert> = {};
    if (input.gracePeriodSeconds === 0) {
      oldPatch.revokedAt = now;
    } else {
      const graceExpiry = new Date(
        now.getTime() + input.gracePeriodSeconds * 1000,
      );
      oldPatch.expiresAt =
        oldCred.expiresAt && oldCred.expiresAt < graceExpiry
          ? oldCred.expiresAt
          : graceExpiry;
    }

    const [updatedOld] = await tx
      .update(integrationCredentials)
      .set(oldPatch)
      .where(eq(integrationCredentials.id, credentialId))
      .returning();

    const newDto = toCredentialDto(created!);
    const oldDtoBefore = toCredentialDto(oldCred);
    const oldDtoAfter = toCredentialDto(updatedOld!);

    await recordAudit(tx, actor, {
      action: "integration_credential.rotated",
      entityType: "integration_credential",
      entityId: created!.id,
      before: oldDtoBefore,
      after: {
        newCredential: newDto,
        previousCredential: oldDtoAfter,
      },
    });

    return {
      credential: newDto,
      previousCredential: oldDtoAfter,
      apiKey,
    };
  });
}

export async function revokeIntegrationCredential(
  actor: Actor,
  clientId: string,
  credentialId: string,
): Promise<IntegrationCredentialDtoShape> {
  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(integrationCredentials)
      .where(
        and(
          eq(integrationCredentials.id, credentialId),
          eq(integrationCredentials.clientId, clientId),
        ),
      )
      .for("update");

    if (!existing) {
      throw new AppError(
        404,
        ProblemCode.NOT_FOUND,
        "Integration credential not found",
        `No credential exists with id "${credentialId}" for this client.`,
      );
    }

    if (existing.revokedAt !== null) {
      return toCredentialDto(existing);
    }

    const now = new Date();
    const [updated] = await tx
      .update(integrationCredentials)
      .set({ revokedAt: now })
      .where(eq(integrationCredentials.id, credentialId))
      .returning();

    const afterDto = toCredentialDto(updated!);
    await recordAudit(tx, actor, {
      action: "integration_credential.revoked",
      entityType: "integration_credential",
      entityId: credentialId,
      before: toCredentialDto(existing),
      after: afterDto,
    });

    return afterDto;
  });
}

export interface AuthenticatedIntegration {
  client: IntegrationClientDtoShape;
  credential: IntegrationCredentialDtoShape;
  store: {
    id: string;
    name: string;
    slug: string;
    status: "ACTIVE" | "ARCHIVED";
  };
}

export async function authenticateApiKey(
  rawKey: string,
): Promise<AuthenticatedIntegration> {
  const parsed = parseApiKey(rawKey);
  if (!parsed) {
    throw new AppError(
      401,
      ProblemCode.UNAUTHORIZED,
      "Unauthorized",
      "Invalid or missing API key.",
    );
  }

  const db = getDb();
  const [row] = await db
    .select({
      credential: integrationCredentials,
      client: integrationClients,
      store: {
        id: stores.id,
        name: stores.name,
        slug: stores.slug,
        status: stores.status,
      },
    })
    .from(integrationCredentials)
    .innerJoin(
      integrationClients,
      eq(integrationClients.id, integrationCredentials.clientId),
    )
    .innerJoin(stores, eq(stores.id, integrationClients.storeId))
    .where(eq(integrationCredentials.keyPrefix, parsed.keyPrefix))
    .limit(1);

  if (!row || !verifyApiKeyHash(parsed.apiKey, row.credential.keyHash)) {
    throw new AppError(
      401,
      ProblemCode.UNAUTHORIZED,
      "Unauthorized",
      "Invalid or missing API key.",
    );
  }

  if (row.credential.revokedAt !== null) {
    throw new AppError(
      401,
      ProblemCode.CREDENTIAL_REVOKED,
      "Credential revoked",
      "This integration credential has been revoked.",
    );
  }

  const now = new Date();
  if (row.credential.expiresAt !== null && row.credential.expiresAt <= now) {
    throw new AppError(
      401,
      ProblemCode.CREDENTIAL_EXPIRED,
      "Credential expired",
      "This integration credential has expired.",
    );
  }

  if (row.client.status !== "ACTIVE") {
    throw new AppError(
      403,
      ProblemCode.INTEGRATION_CLIENT_INACTIVE,
      "Integration client inactive",
      "This integration client is not active.",
    );
  }

  await db
    .update(integrationCredentials)
    .set({ lastUsedAt: now })
    .where(eq(integrationCredentials.id, row.credential.id));

  return {
    client: toClientDto(row.client),
    credential: toCredentialDto({ ...row.credential, lastUsedAt: now }),
    store: row.store,
  };
}
