import { z } from "zod";
import { paginationQuery } from "@/server/pagination";

/**
 * Zod contracts for stores, store settings, warehouses, store-warehouse access
 * and store membership. Single source of truth for validation and OpenAPI.
 */

export const storeStatus = z.enum(["ACTIVE", "ARCHIVED"]);
export const warehouseStatus = z.enum(["ACTIVE", "ARCHIVED"]);
export const storeRole = z.enum(["STORE_MANAGER", "VIEWER"]);
export const reservationPolicy = z.enum(["MANUAL", "AUTOMATIC", "HYBRID"]);

const nameField = z.string().trim().min(1).max(200);
const slugField = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Use lowercase letters, digits and single hyphens.",
  );

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const SUPPORTED_CURRENCIES = new Set(Intl.supportedValuesOf("currency"));

const timezoneField = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isValidTimeZone, "Use an IANA time zone such as Asia/Dhaka.");

const currencyField = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine(
    (value) => /^[A-Z]{3}$/.test(value) && SUPPORTED_CURRENCIES.has(value),
    "Use a supported ISO 4217 currency code.",
  );

const warehouseCodeField = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[A-Za-z0-9_-]+$/, "Use letters, digits, dash or underscore.")
  .transform((value) => value.toUpperCase());

const jsonObject = z.record(z.string(), z.unknown());

/* -------------------------------------------------------------------------- */
/* Store settings                                                             */
/* -------------------------------------------------------------------------- */

export const StoreSettingsDto = z
  .object({
    storeId: z.uuid(),
    reservationPolicyType: reservationPolicy,
    automaticReservationTtlSeconds: z.number().int(),
    currencyCode: z.string().length(3),
    timezone: z.string(),
    stockCacheDurationSeconds: z.number().int(),
    webhookRetryConfig: jsonObject.nullable(),
    reconciliationConfig: jsonObject.nullable(),
    extras: jsonObject.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "StoreSettings" });

/** Settings accepted on store create; every field has a platform default. */
const settingsFields = {
  reservationPolicyType: reservationPolicy.optional(),
  automaticReservationTtlSeconds: z.number().int().min(60).max(604_800).optional(),
  currencyCode: currencyField.optional(),
  timezone: timezoneField.optional(),
  stockCacheDurationSeconds: z.number().int().min(0).max(3600).optional(),
  webhookRetryConfig: jsonObject.nullable().optional(),
  reconciliationConfig: jsonObject.nullable().optional(),
  extras: jsonObject.nullable().optional(),
};

export const StoreSettingsInput = z
  .object(settingsFields)
  .strict()
  .meta({ id: "StoreSettingsInput" });

export const StoreSettingsUpdate = z
  .object(settingsFields)
  .strict()
  .meta({ id: "StoreSettingsUpdate" });

/* -------------------------------------------------------------------------- */
/* Stores                                                                     */
/* -------------------------------------------------------------------------- */

export const StoreDto = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    status: storeStatus,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    archivedAt: z.iso.datetime().nullable(),
    archivedBy: z.string().nullable(),
    /** Caller's effective role on this store (global role for OWNER/ADMIN). */
    role: z.enum(["OWNER", "ADMIN", "STORE_MANAGER", "VIEWER"]),
  })
  .meta({ id: "Store" });

export const StoreDetail = StoreDto.extend({
  settings: StoreSettingsDto.nullable(),
}).meta({ id: "StoreDetail" });

export const StorePage = z
  .object({
    data: z.array(StoreDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "StorePage" });

export const StoreCreate = z
  .object({
    name: nameField,
    slug: slugField,
    settings: StoreSettingsInput.optional(),
  })
  .strict()
  .meta({ id: "StoreCreate" });

export const StoreUpdate = z
  .object({
    name: nameField.optional(),
    slug: slugField.optional(),
    status: storeStatus.optional(),
  })
  .strict()
  .meta({ id: "StoreUpdate" });

export const StoreListQuery = z
  .object({
    ...paginationQuery,
    status: storeStatus.optional(),
  })
  .strict();

/* -------------------------------------------------------------------------- */
/* Warehouses                                                                 */
/* -------------------------------------------------------------------------- */

export const WarehouseDto = z
  .object({
    id: z.uuid(),
    name: z.string(),
    code: z.string(),
    status: warehouseStatus,
    timezone: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    archivedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "Warehouse" });

export const WarehousePage = z
  .object({
    data: z.array(WarehouseDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "WarehousePage" });

export const WarehouseCreate = z
  .object({
    name: nameField,
    code: warehouseCodeField,
    timezone: timezoneField.optional(),
  })
  .strict()
  .meta({ id: "WarehouseCreate" });

export const WarehouseUpdate = z
  .object({
    name: nameField.optional(),
    code: warehouseCodeField.optional(),
    timezone: timezoneField.optional(),
    status: warehouseStatus.optional(),
  })
  .strict()
  .meta({ id: "WarehouseUpdate" });

export const WarehouseListQuery = z
  .object({
    ...paginationQuery,
    status: warehouseStatus.optional(),
  })
  .strict();

/* -------------------------------------------------------------------------- */
/* Store-warehouse access                                                     */
/* -------------------------------------------------------------------------- */

export const StoreWarehouseDto = z
  .object({
    storeId: z.uuid(),
    warehouseId: z.uuid(),
    priority: z.number().int(),
    isDefault: z.boolean(),
    revokedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    warehouse: z.object({
      id: z.uuid(),
      name: z.string(),
      code: z.string(),
      status: warehouseStatus,
    }),
  })
  .meta({ id: "StoreWarehouse" });

export const StoreWarehouseList = z
  .object({ data: z.array(StoreWarehouseDto) })
  .meta({ id: "StoreWarehouseList" });

export const StoreWarehouseGrant = z
  .object({
    priority: z.number().int().min(0).max(10_000).optional(),
    isDefault: z.boolean().optional(),
  })
  .strict()
  .meta({ id: "StoreWarehouseGrant" });

export const StoreWarehouseListQuery = z
  .object({
    includeRevoked: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
  })
  .strict();

/* -------------------------------------------------------------------------- */
/* Store membership (user_store_access)                                       */
/* -------------------------------------------------------------------------- */

export const StoreMemberDto = z
  .object({
    storeId: z.uuid(),
    userId: z.string(),
    name: z.string(),
    email: z.string(),
    role: storeRole,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "StoreMember" });

export const StoreMemberList = z
  .object({ data: z.array(StoreMemberDto) })
  .meta({ id: "StoreMemberList" });

export const StoreMemberUpsert = z
  .object({ role: storeRole })
  .strict()
  .meta({ id: "StoreMemberUpsert" });

export type StoreInput = z.infer<typeof StoreCreate>;
export type StorePatch = z.infer<typeof StoreUpdate>;
export type StoreSettingsPatch = z.infer<typeof StoreSettingsUpdate>;
export type WarehouseInput = z.infer<typeof WarehouseCreate>;
export type WarehousePatch = z.infer<typeof WarehouseUpdate>;
export type StoreWarehouseGrantInput = z.infer<typeof StoreWarehouseGrant>;
