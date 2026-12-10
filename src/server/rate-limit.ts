import { sql } from "drizzle-orm";
import { rateLimitCounters } from "@/db/schema";
import { getDb } from "./db";
import { AppError, ProblemCode } from "./errors";

export const RATE_LIMIT_BUCKETS = {
  integration_general: { limit: 300, windowMs: 60_000 },
  integration_stock: { limit: 60, windowMs: 60_000 },
  dashboard: { limit: 600, windowMs: 60_000 },
} as const;

export type RateLimitBucket = keyof typeof RATE_LIMIT_BUCKETS;
export type RateLimitIdentityType = "USER" | "INTEGRATION_CREDENTIAL";

const BUCKET_ENV_KEYS: Record<RateLimitBucket, string> = {
  integration_general: "RATE_LIMIT_INTEGRATION_GENERAL_PER_MIN",
  integration_stock: "RATE_LIMIT_INTEGRATION_STOCK_CHANGING_PER_MIN",
  dashboard: "RATE_LIMIT_DASHBOARD_PER_MIN",
};

/**
 * Resolve the per-minute limit for a bucket from environment overrides, falling
 * back to `RATE_LIMIT_BUCKETS` defaults if unset or invalid. Reads `process.env`
 * directly so unit tests without full env configuration can run cleanly.
 */
export function getBucketLimit(bucket: RateLimitBucket): number {
  const defaultLimit = RATE_LIMIT_BUCKETS[bucket].limit;
  const raw = process.env[BUCKET_ENV_KEYS[bucket]];
  if (!raw) return defaultLimit;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 100_000) {
    return defaultLimit;
  }
  return parsed;
}

export interface RateLimitResult {
  limit: number;
  remaining: number;
  resetAt: Date;
  count: number;
}

/**
 * Truncate `now` to the start of its fixed UTC window.
 */
export function getWindowStart(now: Date, windowMs: number): Date {
  const ms = now.getTime();
  return new Date(Math.floor(ms / windowMs) * windowMs);
}

/**
 * Atomically increment a fixed-window counter in `rate_limit_counters` and throw
 * `429 RATE_LIMIT_EXCEEDED` with `Retry-After` if the caller exceeds `limit`.
 */
export async function enforceRateLimit(input: {
  identityType: RateLimitIdentityType;
  identityId: string;
  bucket: RateLimitBucket;
  limitOverride?: number;
  now?: Date;
}): Promise<RateLimitResult> {
  const config = RATE_LIMIT_BUCKETS[input.bucket];
  const limit = input.limitOverride ?? getBucketLimit(input.bucket);
  const windowMs = config.windowMs;
  const now = input.now ?? new Date();
  const windowStart = getWindowStart(now, windowMs);
  const resetAt = new Date(windowStart.getTime() + windowMs);

  const db = getDb();
  const [row] = await db
    .insert(rateLimitCounters)
    .values({
      identityType: input.identityType,
      identityId: input.identityId,
      bucket: input.bucket,
      windowStart,
      count: 1,
    })
    .onConflictDoUpdate({
      target: [
        rateLimitCounters.identityType,
        rateLimitCounters.identityId,
        rateLimitCounters.bucket,
        rateLimitCounters.windowStart,
      ],
      set: {
        count: sql`${rateLimitCounters.count} + 1`,
      },
    })
    .returning({ count: rateLimitCounters.count });

  const count = row?.count ?? 1;
  if (count > limit) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((resetAt.getTime() - now.getTime()) / 1000),
    );
    throw new AppError(
      429,
      ProblemCode.RATE_LIMIT_EXCEEDED,
      "Too many requests",
      "Rate limit exceeded. Retry after the specified delay.",
      undefined,
      {
        "retry-after": String(retryAfterSeconds),
        "x-ratelimit-limit": String(limit),
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(Math.floor(resetAt.getTime() / 1000)),
      },
    );
  }

  return {
    limit,
    remaining: Math.max(0, limit - count),
    resetAt,
    count,
  };
}
