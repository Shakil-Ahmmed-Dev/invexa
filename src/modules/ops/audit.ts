import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { auditLog } from "@/db/schema";
import { getDb } from "@/server/db";
import { decodeCursor, encodeCursor } from "@/server/pagination";
import { AuditLogDto, type AuditLogListQueryInput } from "./schemas";

type AuditLogRow = typeof auditLog.$inferSelect;
type AuditLogDtoShape = z.infer<typeof AuditLogDto>;

function toAuditLogDto(row: AuditLogRow): AuditLogDtoShape {
  return {
    id: row.id,
    actorType: row.actorType,
    actorId: row.actorId,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    before: row.before ?? null,
    after: row.after ?? null,
    requestId: row.requestId,
    ip: row.ip,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * List append-only audit log entries using descending `(createdAt, id)` keyset
 * pagination and optional filters. Restricted to global OWNER/ADMIN at route level.
 */
export async function listAuditLogs(
  query: AuditLogListQueryInput,
): Promise<{ data: AuditLogDtoShape[]; nextCursor: string | null }> {
  const db = getDb();
  const filters: SQL[] = [];

  if (query.actorType) {
    filters.push(eq(auditLog.actorType, query.actorType));
  }
  if (query.actorId) {
    filters.push(eq(auditLog.actorId, query.actorId));
  }
  if (query.action) {
    filters.push(eq(auditLog.action, query.action));
  }
  if (query.entityType) {
    filters.push(eq(auditLog.entityType, query.entityType));
  }
  if (query.entityId) {
    filters.push(eq(auditLog.entityId, query.entityId));
  }
  if (query.requestId) {
    filters.push(eq(auditLog.requestId, query.requestId));
  }

  if (query.cursor) {
    const c = decodeCursor(query.cursor);
    filters.push(
      sql`(${auditLog.createdAt}, ${auditLog.id}) < (${c.createdAt.toISOString()}::timestamptz, ${c.id}::uuid)`,
    );
  }

  const rows = await db
    .select()
    .from(auditLog)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(query.limit + 1);

  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const last = page[page.length - 1];

  return {
    data: page.map(toAuditLogDto),
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}
