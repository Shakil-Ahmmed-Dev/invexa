import { z } from "zod";
import { paginationQuery } from "@/server/pagination";
import { positiveQuantityField, trackingMode } from "@/modules/inventory/schemas";

/**
 * Zod contracts for availability and order-bound reservations (D-008).
 * Quantities are decimal strings in the variant base unit (NUMERIC(18,3)).
 */

const quantity = z.string().describe("Decimal string, base unit, 3 fractional digits");
/** External ERP identifiers (order ids, fulfillment references). */
const externalIdField = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[\x21-\x7E]+$/, "Use printable ASCII without spaces.");
const noteField = z.string().trim().min(1).max(1000);

export const MAX_RESERVATION_ITEMS = 100;
export const MAX_AVAILABILITY_VARIANTS = 100;

export const reservationStatus = z.enum([
  "ACTIVE",
  "PARTIALLY_FULFILLED",
  "FULFILLED",
  "CANCELLED",
  "EXPIRED",
]);
export const reservationPolicy = z.enum(["MANUAL", "AUTOMATIC", "HYBRID"]);

function uniqueVariants(
  items: { variantId: string }[],
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (seen.has(item.variantId)) {
      ctx.addIssue({
        code: "custom",
        path: ["items", index, "variantId"],
        message: "Each variant may appear only once.",
      });
    }
    seen.add(item.variantId);
  });
}

/* -------------------------------------------------------------------------- */
/* Availability                                                               */
/* -------------------------------------------------------------------------- */

export const AvailabilityQuery = z
  .object({
    /** Comma-separated variant ids. */
    variantIds: z
      .string()
      .trim()
      .min(1)
      .transform((value, ctx) => {
        const ids = [...new Set(value.split(",").map((id) => id.trim()).filter(Boolean))];
        if (ids.length === 0 || ids.length > MAX_AVAILABILITY_VARIANTS) {
          ctx.addIssue({
            code: "custom",
            message: `Provide between 1 and ${MAX_AVAILABILITY_VARIANTS} variant ids.`,
          });
          return z.NEVER;
        }
        for (const id of ids) {
          if (!z.uuid().safeParse(id).success) {
            ctx.addIssue({ code: "custom", message: `"${id}" is not a UUID.` });
            return z.NEVER;
          }
        }
        return ids;
      })
      .meta({ description: "Comma-separated variant ids (max 100)" }),
  })
  .strict();

export const VariantAvailabilityDto = z
  .object({
    variantId: z.uuid(),
    trackingMode,
    onHand: quantity,
    reserved: quantity,
    available: quantity,
  })
  .meta({ id: "VariantAvailability" });

export const AvailabilityResponse = z
  .object({
    storeId: z.uuid(),
    data: z.array(VariantAvailabilityDto),
    asOf: z.iso.datetime(),
  })
  .meta({ id: "Availability" });

/* -------------------------------------------------------------------------- */
/* Reservations                                                               */
/* -------------------------------------------------------------------------- */

export const ReservationItemDto = z
  .object({
    id: z.uuid(),
    variantId: z.uuid(),
    requestedQuantity: quantity,
    fulfilledQuantity: quantity,
    releasedQuantity: quantity,
    /** requested - fulfilled - released: still held against stock. */
    remainingQuantity: quantity,
    status: reservationStatus,
  })
  .meta({ id: "ReservationItem" });

export const ReservationDto = z
  .object({
    id: z.uuid(),
    storeId: z.uuid(),
    externalOrderId: z.string(),
    status: reservationStatus,
    policyType: reservationPolicy,
    ttlSeconds: z.number().int().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    requestedAt: z.iso.datetime(),
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    items: z.array(ReservationItemDto),
  })
  .meta({ id: "Reservation" });

export const ReservationPage = z
  .object({
    data: z.array(ReservationDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "ReservationPage" });

export const ReservationListQuery = z
  .object({
    ...paginationQuery,
    status: reservationStatus.optional(),
    externalOrderId: externalIdField.optional(),
  })
  .strict();

export const ReservationCreate = z
  .object({
    externalOrderId: externalIdField,
    items: z
      .array(
        z
          .object({ variantId: z.uuid(), quantity: positiveQuantityField })
          .strict(),
      )
      .min(1)
      .max(MAX_RESERVATION_ITEMS),
  })
  .strict()
  .superRefine((value, ctx) => uniqueVariants(value.items, ctx))
  .meta({ id: "ReservationCreate" });

/* -------------------------------------------------------------------------- */
/* Fulfillment / cancellation                                                 */
/* -------------------------------------------------------------------------- */

export const FulfillmentItemDto = z
  .object({
    reservationItemId: z.uuid(),
    variantId: z.uuid(),
    quantity,
    stockMovementId: z.uuid(),
  })
  .meta({ id: "FulfillmentItem" });

export const FulfillmentDto = z
  .object({
    id: z.uuid(),
    reservationId: z.uuid(),
    externalReference: z.string(),
    warehouseId: z.uuid().nullable(),
    fulfilledAt: z.iso.datetime(),
    actorId: z.string().nullable(),
    items: z.array(FulfillmentItemDto),
  })
  .meta({ id: "Fulfillment" });

export const FulfillmentResult = z
  .object({
    fulfillment: FulfillmentDto,
    reservation: ReservationDto,
  })
  .meta({ id: "FulfillmentResult" });

export const ReservationFulfill = z
  .object({
    /** ERP shipment/invoice reference; unique per store, so retries replay. */
    externalReference: externalIdField,
    /** Required when any fulfilled variant uses WAREHOUSE tracking; optional traceability otherwise. */
    warehouseId: z.uuid().optional(),
    items: z
      .array(
        z
          .object({ variantId: z.uuid(), quantity: positiveQuantityField })
          .strict(),
      )
      .min(1)
      .max(MAX_RESERVATION_ITEMS),
  })
  .strict()
  .superRefine((value, ctx) => uniqueVariants(value.items, ctx))
  .meta({ id: "ReservationFulfill" });

export const ReservationCancel = z
  .object({
    reasonCode: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_.-]+$/, "Use letters, digits, dot, dash or underscore.")
      .optional(),
    note: noteField.optional(),
  })
  .strict()
  .meta({ id: "ReservationCancel" });

export type ReservationCreateInput = z.infer<typeof ReservationCreate>;
export type ReservationFulfillInput = z.infer<typeof ReservationFulfill>;
export type ReservationCancelInput = z.infer<typeof ReservationCancel>;
export type ReservationShape = z.infer<typeof ReservationDto>;
export type FulfillmentShape = z.infer<typeof FulfillmentDto>;
export type AvailabilityShape = z.infer<typeof AvailabilityResponse>;
