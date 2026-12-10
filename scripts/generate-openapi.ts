import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { createDocument } from "zod-openapi";

/**
 * Generates `openapi.json` from the Zod schemas that also validate responses.
 * Run with `pnpm openapi:generate` and commit the output.
 */

const Problem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    code: z.string(),
    detail: z.string().optional(),
    instance: z.string().optional(),
    requestId: z.string().optional(),
  })
  .meta({ id: "Problem" });

const Health = z
  .object({
    status: z.literal("ok"),
    database: z.literal("ok"),
    timestamp: z.string(),
    durationMs: z.number().int(),
  })
  .meta({ id: "Health" });

const Me = z
  .object({
    user: z.object({
      id: z.string(),
      name: z.string(),
      email: z.string(),
      role: z.string(),
      mustChangePassword: z.boolean(),
    }),
    stores: z.array(
      z.object({
        storeId: z.string(),
        storeName: z.string(),
        storeSlug: z.string(),
        role: z.string(),
      }),
    ),
  })
  .meta({ id: "Me" });

const TickRequest = z
  .object({
    categories: z
      .array(z.enum(["expiries", "outbox", "reconciliation", "cleanup"]))
      .optional(),
  })
  .meta({ id: "TickRequest" });

const TickResponse = z
  .object({
    processed: z.number().int(),
    failed: z.number().int(),
    deadLettered: z.number().int(),
    remaining: z.number().int(),
    durationMs: z.number().int(),
  })
  .meta({ id: "TickResponse" });

const problemContent = {
  "application/problem+json": { schema: Problem },
};

const document = createDocument({
  openapi: "3.1.0",
  info: {
    title: "Invexa API",
    version: "1.0.0",
    description: "Centralized inventory platform API. Phase 1 foundation.",
  },
  paths: {
    "/api/v1/health": {
      get: {
        summary: "Health check",
        responses: {
          "200": {
            description: "Service and database healthy",
            content: { "application/json": { schema: Health } },
          },
          "503": { description: "Database unavailable", content: problemContent },
        },
      },
    },
    "/api/v1/me": {
      get: {
        summary: "Current session and store access",
        responses: {
          "200": {
            description: "Current user",
            content: { "application/json": { schema: Me } },
          },
          "401": { description: "Not authenticated", content: problemContent },
        },
      },
    },
    "/api/internal/tick": {
      post: {
        summary: "Run bounded background work",
        requestBody: {
          required: false,
          content: { "application/json": { schema: TickRequest } },
        },
        responses: {
          "200": {
            description: "Tick summary",
            content: { "application/json": { schema: TickResponse } },
          },
          "400": { description: "Invalid categories", content: problemContent },
          "401": { description: "Invalid bearer token", content: problemContent },
        },
      },
    },
  },
});

const outPath = join(process.cwd(), "openapi.json");
writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
console.log(`Wrote ${outPath}`);
