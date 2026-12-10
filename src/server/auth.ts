import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import * as schema from "@/db/schema";
import { getDb } from "./db";
import { getEnv } from "./env";

function createAuth() {
  const env = getEnv();
  return betterAuth({
    appName: "Invexa",
    baseURL: env.BETTER_AUTH_URL ?? env.APP_URL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.APP_URL],
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema,
      usePlural: false,
    }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      autoSignIn: true,
      minPasswordLength: 8,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "VIEWER",
          input: false,
        },
        mustChangePassword: {
          type: "boolean",
          required: false,
          defaultValue: true,
          input: false,
        },
      },
    },
  });
}

let instance: ReturnType<typeof createAuth> | undefined;

/**
 * Better Auth instance. Human authentication only (email + password, database
 * sessions). Integration machines authenticate with per-store API keys handled
 * by our own middleware, not Better Auth.
 */
export function getAuth(): ReturnType<typeof createAuth> {
  if (!instance) {
    instance = createAuth();
  }
  return instance;
}
