import "dotenv/config";
import { eq } from "drizzle-orm";
import { user } from "@/db/schema";
import { getAuth } from "@/server/auth";
import { closeDb, getDb } from "@/server/db";
import { getEnv } from "@/server/env";

/**
 * Idempotent owner bootstrap.
 *
 * - Creates the initial OWNER account if it does not exist.
 * - Never overwrites an existing user's password or role.
 * - Refuses to run in production unless ALLOW_OWNER_SEED=true.
 */
async function main() {
  const env = getEnv();

  if (env.NODE_ENV === "production" && env.ALLOW_OWNER_SEED !== true) {
    throw new Error(
      "Refusing to seed owner in production without ALLOW_OWNER_SEED=true",
    );
  }

  const email = env.OWNER_EMAIL;
  const password = env.OWNER_PASSWORD;
  const name = env.OWNER_NAME ?? "Invexa Owner";

  if (!email || !password) {
    throw new Error("OWNER_EMAIL and OWNER_PASSWORD must be set");
  }

  const db = getDb();
  const existing = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email))
    .limit(1);

  if (existing.length > 0) {
    console.log(`Owner seed skipped: ${email} already exists (no changes made).`);
    return;
  }

  const auth = getAuth();
  await auth.api.signUpEmail({
    body: { email, password, name },
  });

  await db
    .update(user)
    .set({ role: "OWNER", mustChangePassword: true, emailVerified: true })
    .where(eq(user.email, email));

  console.log(`Owner created: ${email} (password change required on first login).`);
}

main()
  .catch((error) => {
    console.error("Owner seed failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
