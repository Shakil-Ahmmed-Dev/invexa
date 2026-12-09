import { auditLog } from "@/db/schema";
import type { Executor } from "./db";

/** Who performed a mutation, threaded from the route handler into services. */
export interface Actor {
  userId: string;
  requestId?: string;
  /** Defaults to USER. INTEGRATION marks API-key mutations; SYSTEM marks automated transitions. */
  actorType?: "USER" | "INTEGRATION" | "SYSTEM";
}

/** Actor for automated work (lazy expiry, the tick sweeper). */
export const SYSTEM_ACTOR: Actor = { userId: "system", actorType: "SYSTEM" };

/**
 * Append an audit row. Call inside the same transaction as the mutation so the
 * audit entry commits or rolls back with it. `before`/`after` must be
 * JSON-serialisable snapshots (DTOs), never secrets.
 */
export async function recordAudit(
  executor: Executor,
  actor: Actor,
  entry: {
    action: string;
    entityType: string;
    entityId: string;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
  },
): Promise<void> {
  await executor.insert(auditLog).values({
    actorType: actor.actorType ?? "USER",
    actorId: actor.userId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: entry.before ?? null,
    after: entry.after ?? null,
    requestId: actor.requestId ?? null,
  });
}
