import { z } from "zod";
import { positiveQuantityField } from "@/modules/inventory/schemas";
import { paginationQuery } from "@/server/pagination";

/**
 * Zod contracts for stock returns (`RESTOCK` / `WRITE_OFF`).
 * Append-only records; no multi-stage return state machine in MVP (D-017).
 */

export const ReturnDispositionSchema = z.enum(["RESTOCK", "WRITE_OFF"]);

export const IntegrationReturnCreate = z
  .object({
    variantId: z.uuid(),
    quantity: positiveQuantityField,
    disposition: ReturnDispositionSchema,
    reasonCode: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_.-]+$/, "Use letters, digits, dot, dash or underscore."),
    note: z.string().trim().max(500).nullable().optional(),
    fulfillmentId: z.uuid().nullable().optional(),
    externalOrderId: z.string().trim().min(1).max(128).nullable().optional(),
    warehouseId: z.uuid().nullable().optional(),
  })
  .strict()
  .meta({ id: "IntegrationReturnCreate" });

export const ReturnCreate = IntegrationReturnCreate.extend({
  storeId: z.uuid(),
})
  .strict()
  .meta({ id: "ReturnCreate" });

export const ReturnDto = z
  .object({
    id: z.uuid(),
    storeId: z.uuid(),
    variantId: z.uuid(),
    fulfillmentId: z.uuid().nullable(),
    quantity: z.string().describe("Decimal string, base unit, 3 fractional digits"),
    disposition: ReturnDispositionSchema,
    reasonCode: z.string(),
    note: z.string().nullable(),
    externalOrderId: z.string().nullable(),
    actorId: z.string().nullable(),
    stockMovementId: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Return" });

export const ReturnListQuery = z
  .object({
    ...paginationQuery,
    storeId: z.uuid().optional(),
    variantId: z.uuid().optional(),
    disposition: ReturnDispositionSchema.optional(),
    externalOrderId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export const ReturnPage = z
  .object({
    data: z.array(ReturnDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "ReturnPage" });

export type IntegrationReturnCreateInput = z.infer<typeof IntegrationReturnCreate>;
export type ReturnCreateInput = z.infer<typeof ReturnCreate>;
export type ReturnShape = z.infer<typeof ReturnDto>;
