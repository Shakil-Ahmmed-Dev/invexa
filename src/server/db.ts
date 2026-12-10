import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/db/schema";
import { getEnv } from "./env";

type SqlClient = ReturnType<typeof postgres>;
type Database = ReturnType<typeof drizzle<typeof schema>>;

let client: SqlClient | undefined;
let database: Database | undefined;

/**
 * Pooled application connection. `prepare: false` is required for Neon's
 * pooled endpoint (PgBouncer transaction mode) and is safe on vanilla Postgres.
 */
export function getSql(): SqlClient {
  if (!client) {
    const env = getEnv();
    client = postgres(env.DATABASE_URL, {
      prepare: false,
      max: 10,
      idle_timeout: 20,
      connect_timeout: 10,
    });
  }
  return client;
}

export function getDb(): Database {
  if (!database) {
    database = drizzle(getSql(), { schema });
  }
  return database;
}

export async function closeDb(): Promise<void> {
  if (client) {
    await client.end({ timeout: 5 });
    client = undefined;
    database = undefined;
  }
}
