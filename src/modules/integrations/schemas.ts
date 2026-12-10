import { z } from "zod";
import { paginationQuery } from "@/server/pagination";

/**
 * Zod contracts for integration clients, credentials, and machine auth metadata.
 * Single source of truth for request/response validation and OpenAPI.
 */

export const INTEGRATION_SCOPES = [
  "catalog:read",
  "inventory:read",
  "reservations:read",
  "reservations:write",
  "returns:write",
  "events:read",
] as const;

export type IntegrationScope = (typeof INTEGRATION_SCOPES)[number];

export const IntegrationScopeSchema = z.enum(INTEGRATION_SCOPES);
export const IntegrationStatusSchema = z.enum(["ACTIVE", "REVOKED", "ARCHIVED"]);

const clientNameField = z.string().trim().min(1).max(120);
const erpKeyField = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(
    /^[a-z0-9][a-z0-9_-]*$/,
    "Use lowercase letters, digits, hyphens, or underscores starting with a letter or digit.",
  );

/* -------------------------------------------------------------------------- */
/* DTOs                                                                       */
/* -------------------------------------------------------------------------- */

export const IntegrationClientDto = z
  .object({
    id: z.uuid(),
    storeId: z.uuid(),
    name: z.string(),
    erpKey: z.string(),
    status: IntegrationStatusSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    archivedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "IntegrationClient" });

export const IntegrationCredentialDto = z
  .object({
    id: z.uuid(),
    clientId: z.uuid(),
    keyPrefix: z.string(),
    scopes: z.array(IntegrationScopeSchema),
    lastUsedAt: z.iso.datetime().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "IntegrationCredential" });

export const IntegrationClientDetailDto = IntegrationClientDto.extend({
  credentials: z.array(IntegrationCredentialDto),
}).meta({ id: "IntegrationClientDetail" });

export const IntegrationClientPage = z
  .object({
    data: z.array(IntegrationClientDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "IntegrationClientPage" });

export const IntegrationCredentialList = z
  .object({
    data: z.array(IntegrationCredentialDto),
  })
  .meta({ id: "IntegrationCredentialList" });

export const IntegrationCredentialCreatedDto = z
  .object({
    credential: IntegrationCredentialDto,
    apiKey: z.string(),
  })
  .meta({ id: "IntegrationCredentialCreated" });

export const IntegrationCredentialRotatedDto = z
  .object({
    credential: IntegrationCredentialDto,
    previousCredential: IntegrationCredentialDto,
    apiKey: z.string(),
  })
  .meta({ id: "IntegrationCredentialRotated" });

export const IntegrationMeDto = z
  .object({
    client: IntegrationClientDto,
    credential: IntegrationCredentialDto,
    store: z.object({
      id: z.uuid(),
      name: z.string(),
      slug: z.string(),
      status: z.enum(["ACTIVE", "ARCHIVED"]),
    }),
  })
  .meta({ id: "IntegrationMe" });

/* -------------------------------------------------------------------------- */
/* Inputs & Queries                                                           */
/* -------------------------------------------------------------------------- */

export const IntegrationClientListQuery = z
  .object({
    ...paginationQuery,
    status: IntegrationStatusSchema.optional(),
    storeId: z.uuid().optional(),
    erpKey: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const IntegrationClientCreate = z
  .object({
    storeId: z.uuid(),
    name: clientNameField,
    erpKey: erpKeyField,
  })
  .strict()
  .meta({ id: "IntegrationClientCreate" });

export const IntegrationClientUpdate = z
  .object({
    name: clientNameField.optional(),
    erpKey: erpKeyField.optional(),
    status: IntegrationStatusSchema.optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined ||
      data.erpKey !== undefined ||
      data.status !== undefined,
    { message: "At least one field must be provided." },
  )
  .meta({ id: "IntegrationClientUpdate" });

export const IntegrationCredentialListQuery = z
  .object({
    includeRevoked: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
  })
  .strict();

export const IntegrationCredentialCreate = z
  .object({
    scopes: z.array(IntegrationScopeSchema).min(1),
    expiresAt: z.iso.datetime().nullable().optional(),
  })
  .strict()
  .meta({ id: "IntegrationCredentialCreate" });

export const IntegrationCredentialRotate = z
  .object({
    scopes: z.array(IntegrationScopeSchema).min(1).optional(),
    expiresAt: z.iso.datetime().nullable().optional(),
    gracePeriodSeconds: z.number().int().min(0).max(86_400).default(0),
  })
  .strict()
  .meta({ id: "IntegrationCredentialRotate" });

export type IntegrationClientDtoShape = z.infer<typeof IntegrationClientDto>;
export type IntegrationClientDetailShape = z.infer<typeof IntegrationClientDetailDto>;
export type IntegrationCredentialDtoShape = z.infer<typeof IntegrationCredentialDto>;
export type IntegrationClientCreateInput = z.infer<typeof IntegrationClientCreate>;
export type IntegrationClientUpdateInput = z.infer<typeof IntegrationClientUpdate>;
export type IntegrationCredentialCreateInput = z.infer<typeof IntegrationCredentialCreate>;
export type IntegrationCredentialRotateInput = z.infer<typeof IntegrationCredentialRotate>;
export type IntegrationMeShape = z.infer<typeof IntegrationMeDto>;
