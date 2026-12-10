import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import {
  GenericContainer,
  Wait,
  type StartedTestContainer,
} from "testcontainers";

export interface TestDatabase {
  url: string;
  stop: () => Promise<void>;
}

/**
 * Start a PostgreSQL 18 database for integration tests.
 *
 * If TEST_DATABASE_URL is set (CI service container) it is used as-is;
 * otherwise a Testcontainers instance is started (local development).
 */
export async function startTestDatabase(): Promise<TestDatabase> {
  const external = process.env.TEST_DATABASE_URL;
  if (external) {
    return { url: external, stop: async () => {} };
  }

  let container: StartedTestContainer | undefined;
  try {
    container = await new GenericContainer("postgres:18")
      .withEnvironment({
        POSTGRES_USER: "postgres",
        POSTGRES_PASSWORD: "postgres",
        POSTGRES_DB: "invexa_test",
      })
      .withExposedPorts(5432)
      .withWaitStrategy(
        Wait.forLogMessage("database system is ready to accept connections", 2),
      )
      .withStartupTimeout(120_000)
      .start();
  } catch (error) {
    throw new Error(
      `Failed to start test PostgreSQL container. Is Docker running? ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const port = container.getMappedPort(5432);
  const url = `postgres://postgres:postgres@127.0.0.1:${port}/invexa_test`;
  return { url, stop: async () => { await container?.stop(); } };
}

/** Apply all committed Drizzle migrations to the database. */
export async function migrateDatabase(url: string): Promise<void> {
  const client = postgres(url, { max: 1, prepare: false });
  try {
    await migrate(drizzle(client), { migrationsFolder: "drizzle" });
  } finally {
    await client.end({ timeout: 5 });
  }
}

export function connect(url: string) {
  return postgres(url, { max: 1, prepare: false });
}
