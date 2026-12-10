import { z } from "zod";

/**
 * Runtime environment schema. Parsed lazily so that importing a module during
 * `next build` does not require a live database or every secret to be present.
 */
const booleanFromString = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === "boolean" ? v : v.toLowerCase() === "true"));

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DIRECT_DATABASE_URL: z.string().min(1).optional(),

  APP_URL: z.string().url().default("http://localhost:3000"),
  BETTER_AUTH_URL: z.string().url().optional(),
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),

  CRON_SECRET: z.string().min(1).optional(),

  OWNER_EMAIL: z.string().email().optional(),
  OWNER_PASSWORD: z.string().min(8).optional(),
  OWNER_NAME: z.string().min(1).optional(),
  ALLOW_OWNER_SEED: booleanFromString.optional(),

  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  TICK_MAX_JOBS: z.coerce.number().int().positive().max(500).default(50),
  TICK_MAX_DURATION_MS: z.coerce.number().int().positive().max(60_000).default(20_000),

  RATE_LIMIT_INTEGRATION_GENERAL_PER_MIN: z.coerce
    .number()
    .int()
    .positive()
    .max(100_000)
    .default(300),
  RATE_LIMIT_INTEGRATION_STOCK_CHANGING_PER_MIN: z.coerce
    .number()
    .int()
    .positive()
    .max(100_000)
    .default(60),
  RATE_LIMIT_DASHBOARD_PER_MIN: z.coerce
    .number()
    .int()
    .positive()
    .max(100_000)
    .default(600),

  ALERT_WEBHOOK_URL: z.string().url().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

/**
 * Convert empty or whitespace-only environment values (e.g. `KEY=` in `.env`)
 * to `undefined` so optional/defaulted schema fields behave as unset, while
 * leaving non-empty values (including any leading/trailing spaces) intact.
 */
function normalizeEnv(
  raw: NodeJS.ProcessEnv,
): Record<string, string | undefined> {
  const normalized: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(raw)) {
    normalized[key] =
      typeof value === "string" && value.trim() === "" ? undefined : value;
  }
  return normalized;
}

export function parseEnv(raw: NodeJS.ProcessEnv): Env {
  return EnvSchema.parse(normalizeEnv(raw));
}

let cached: Env | undefined;

export function getEnv(): Env {
  if (!cached) {
    cached = parseEnv(process.env);
  }
  return cached;
}

/** Test helper: clear the memoised environment (useful in tests). */
export function resetEnvCache() {
  cached = undefined;
}
