import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  erpProductMappings,
  integrationClients,
  productVariants,
} from "@/db/schema";
import { lockIntegrationClient } from "@/modules/integrations/clients";
import { recordAudit, type Actor } from "@/server/audit";
import { getDb, type Executor } from "@/server/db";
import { mapWriteError } from "@/server/db-errors";
import { AppError, ProblemCode } from "@/server/errors";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import {
  ErpProductMappingListQuery,
  type ErpProductMappingBulkUpsertInput,
  type ErpProductMappingBulkUpsertResultShape,
  type ErpProductMappingCreateInput,
  type ErpProductMappingDtoShape,
  type ErpProductMappingResolveResponseShape,
  type ErpProductMappingUpdateInput,
} from "./schemas";

type MappingRow = typeof erpProductMappings.$inferSelect;

export function toProductMappingDto(row: MappingRow): ErpProductMappingDtoShape {
  return {
    id: row.id,
    clientId: row.clientId,
    externalProductId: row.externalProductId,
    variantId: row.variantId,
    externalSku: row.externalSku,
    barcode: row.barcode,
    mappingSource: row.mappingSource,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mappingNotFound(mappingId: string): AppError {
  return new AppError(
    404,
    ProblemCode.NOT_FOUND,
    "Product mapping not found",
    `No product mapping exists with id "${mappingId}" for this integration client.`,
  );
}

function assertClientNotArchived(status: string): void {
  if (status === "ARCHIVED") {
    throw new AppError(
      409,
      ProblemCode.INTEGRATION_CLIENT_ARCHIVED,
      "Integration client archived",
      "Archived integration clients cannot modify product mappings.",
    );
  }
}

async function assertVariantsExist(tx: Executor, variantIds: string[]): Promise<void> {
  const uniqueIds = [...new Set(variantIds)];
  if (uniqueIds.length === 0) return;

  const found = await tx
    .select({ id: productVariants.id })
    .from(productVariants)
    .where(inArray(productVariants.id, uniqueIds));

  const foundSet = new Set(found.map((row) => row.id));
  const missing = uniqueIds.find((id) => !foundSet.has(id));
  if (missing) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Variant not found",
      `No product variant exists with id "${missing}".`,
    );
  }
}

async function lockProductMapping(
  tx: Executor,
  clientId: string,
  mappingId: string,
): Promise<MappingRow> {
  const [row] = await tx
    .select()
    .from(erpProductMappings)
    .where(
      and(
        eq(erpProductMappings.id, mappingId),
        eq(erpProductMappings.clientId, clientId),
      ),
    )
    .for("update");
  if (!row) throw mappingNotFound(mappingId);
  return row;
}

export async function listProductMappings(
  clientId: string,
  query: z.infer<typeof ErpProductMappingListQuery>,
): Promise<{ data: ErpProductMappingDtoShape[]; nextCursor: string | null }> {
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

  const conditions: SQL[] = [eq(erpProductMappings.clientId, clientId)];
  if (query.status) conditions.push(eq(erpProductMappings.status, query.status));
  if (query.variantId) conditions.push(eq(erpProductMappings.variantId, query.variantId));
  if (query.externalProductId) {
    conditions.push(eq(erpProductMappings.externalProductId, query.externalProductId));
  }
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${erpProductMappings.createdAt}, ${erpProductMappings.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await db
    .select()
    .from(erpProductMappings)
    .where(and(...conditions))
    .orderBy(desc(erpProductMappings.createdAt), desc(erpProductMappings.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map(toProductMappingDto),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

export async function getProductMapping(
  clientId: string,
  mappingId: string,
): Promise<ErpProductMappingDtoShape> {
  const [row] = await getDb()
    .select()
    .from(erpProductMappings)
    .where(
      and(
        eq(erpProductMappings.id, mappingId),
        eq(erpProductMappings.clientId, clientId),
      ),
    )
    .limit(1);
  if (!row) throw mappingNotFound(mappingId);
  return toProductMappingDto(row);
}

export async function createProductMapping(
  actor: Actor,
  clientId: string,
  input: ErpProductMappingCreateInput,
): Promise<ErpProductMappingDtoShape> {
  try {
    return await getDb().transaction(async (tx) => {
      const client = await lockIntegrationClient(tx, clientId, "share");
      assertClientNotArchived(client.status);
      await assertVariantsExist(tx, [input.variantId]);

      const [created] = await tx
        .insert(erpProductMappings)
        .values({
          clientId,
          externalProductId: input.externalProductId,
          variantId: input.variantId,
          externalSku: input.externalSku ?? null,
          barcode: input.barcode ?? null,
          mappingSource: input.mappingSource,
          status: input.status,
        })
        .returning();

      const dto = toProductMappingDto(created!);
      await recordAudit(tx, actor, {
        action: "erp_product_mapping.created",
        entityType: "erp_product_mapping",
        entityId: created!.id,
        after: dto,
      });
      return dto;
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    mapWriteError(error, {
      conflictDetail: `A product mapping already exists for externalProductId "${input.externalProductId}" on this integration client.`,
    });
  }
}

export async function bulkUpsertProductMappings(
  actor: Actor,
  clientId: string,
  input: ErpProductMappingBulkUpsertInput,
): Promise<ErpProductMappingBulkUpsertResultShape> {
  return getDb().transaction(async (tx) => {
    const client = await lockIntegrationClient(tx, clientId, "share");
    assertClientNotArchived(client.status);
    await assertVariantsExist(
      tx,
      input.items.map((item) => item.variantId),
    );

    const externalIds = input.items.map((item) => item.externalProductId);
    const existingRows = await tx
      .select({ externalProductId: erpProductMappings.externalProductId })
      .from(erpProductMappings)
      .where(
        and(
          eq(erpProductMappings.clientId, clientId),
          inArray(erpProductMappings.externalProductId, externalIds),
        ),
      );
    const existingSet = new Set(existingRows.map((row) => row.externalProductId));

    const now = new Date();
    const results: ErpProductMappingDtoShape[] = [];
    let created = 0;
    let updated = 0;

    for (const item of input.items) {
      if (existingSet.has(item.externalProductId)) {
        updated += 1;
      } else {
        created += 1;
      }

      const [row] = await tx
        .insert(erpProductMappings)
        .values({
          clientId,
          externalProductId: item.externalProductId,
          variantId: item.variantId,
          externalSku: item.externalSku ?? null,
          barcode: item.barcode ?? null,
          mappingSource: item.mappingSource,
          status: item.status,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [erpProductMappings.clientId, erpProductMappings.externalProductId],
          set: {
            variantId: item.variantId,
            externalSku: item.externalSku ?? null,
            barcode: item.barcode ?? null,
            mappingSource: item.mappingSource,
            status: item.status,
            updatedAt: now,
          },
        })
        .returning();

      results.push(toProductMappingDto(row!));
    }

    await recordAudit(tx, actor, {
      action: "erp_product_mapping.bulk_upserted",
      entityType: "integration_client",
      entityId: clientId,
      after: { created, updated, total: results.length },
    });

    return {
      created,
      updated,
      data: results,
    };
  });
}

export async function updateProductMapping(
  actor: Actor,
  clientId: string,
  mappingId: string,
  input: ErpProductMappingUpdateInput,
): Promise<ErpProductMappingDtoShape> {
  return getDb().transaction(async (tx) => {
    const client = await lockIntegrationClient(tx, clientId, "share");
    assertClientNotArchived(client.status);

    const existing = await lockProductMapping(tx, clientId, mappingId);
    if (input.variantId !== undefined) {
      await assertVariantsExist(tx, [input.variantId]);
    }

    const patch: Partial<typeof erpProductMappings.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.variantId !== undefined) patch.variantId = input.variantId;
    if (input.externalSku !== undefined) patch.externalSku = input.externalSku;
    if (input.barcode !== undefined) patch.barcode = input.barcode;
    if (input.mappingSource !== undefined) patch.mappingSource = input.mappingSource;
    if (input.status !== undefined) patch.status = input.status;

    const [updated] = await tx
      .update(erpProductMappings)
      .set(patch)
      .where(eq(erpProductMappings.id, mappingId))
      .returning();

    const beforeDto = toProductMappingDto(existing);
    const afterDto = toProductMappingDto(updated!);

    await recordAudit(tx, actor, {
      action: "erp_product_mapping.updated",
      entityType: "erp_product_mapping",
      entityId: mappingId,
      before: beforeDto,
      after: afterDto,
    });

    return afterDto;
  });
}

export async function archiveProductMapping(
  actor: Actor,
  clientId: string,
  mappingId: string,
): Promise<void> {
  await getDb().transaction(async (tx) => {
    const client = await lockIntegrationClient(tx, clientId, "share");
    assertClientNotArchived(client.status);

    const existing = await lockProductMapping(tx, clientId, mappingId);
    const beforeDto = toProductMappingDto(existing);

    const [updated] = await tx
      .update(erpProductMappings)
      .set({ status: "ARCHIVED", updatedAt: new Date() })
      .where(eq(erpProductMappings.id, mappingId))
      .returning();

    await recordAudit(tx, actor, {
      action: "erp_product_mapping.archived",
      entityType: "erp_product_mapping",
      entityId: mappingId,
      before: beforeDto,
      after: toProductMappingDto(updated!),
    });
  });
}

export async function resolveExternalProducts(
  clientId: string,
  externalProductIds: string[],
): Promise<ErpProductMappingResolveResponseShape> {
  const uniqueIds = [...new Set(externalProductIds)];
  if (uniqueIds.length === 0) {
    return { data: [], unmappedExternalProductIds: [] };
  }

  const rows = await getDb()
    .select()
    .from(erpProductMappings)
    .where(
      and(
        eq(erpProductMappings.clientId, clientId),
        eq(erpProductMappings.status, "ACTIVE"),
        inArray(erpProductMappings.externalProductId, uniqueIds),
      ),
    );

  const byExternalId = new Map(
    rows.map((row) => [row.externalProductId, toProductMappingDto(row)]),
  );

  const data: ErpProductMappingDtoShape[] = [];
  const unmappedExternalProductIds: string[] = [];

  for (const id of uniqueIds) {
    const match = byExternalId.get(id);
    if (match) {
      data.push(match);
    } else {
      unmappedExternalProductIds.push(id);
    }
  }

  return { data, unmappedExternalProductIds };
}
