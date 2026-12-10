import { describe, expect, it } from "vitest";
import {
  AvailabilityQuery,
  MAX_AVAILABILITY_VARIANTS,
  MAX_RESERVATION_ITEMS,
  ReservationCancel,
  ReservationCreate,
  ReservationFulfill,
} from "@/modules/reservations/schemas";

const v1 = "0190f5a4-0000-7000-8000-000000000001";
const v2 = "0190f5a4-0000-7000-8000-000000000002";
const wh = "0190f5a4-0000-7000-8000-000000000099";

describe("AvailabilityQuery", () => {
  it("parses and deduplicates comma-separated UUIDs", () => {
    const parsed = AvailabilityQuery.safeParse({
      variantIds: ` ${v1} , ${v2}, ${v1} `,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.variantIds).toEqual([v1, v2]);
    }
  });

  it("rejects empty, non-UUID, or oversized variant lists", () => {
    expect(AvailabilityQuery.safeParse({ variantIds: "" }).success).toBe(false);
    expect(AvailabilityQuery.safeParse({ variantIds: "not-a-uuid" }).success).toBe(false);
    const overLimit = Array.from(
      { length: MAX_AVAILABILITY_VARIANTS + 1 },
      (_, i) => `0190f5a4-0000-7000-8000-${String(i + 1).padStart(12, "0")}`,
    ).join(",");
    expect(AvailabilityQuery.safeParse({ variantIds: overLimit }).success).toBe(false);
  });
});

describe("ReservationCreate", () => {
  it("accepts valid order reservations and rejects duplicate variants", () => {
    expect(
      ReservationCreate.safeParse({
        externalOrderId: "ORD-1001",
        items: [
          { variantId: v1, quantity: "2.5" },
          { variantId: v2, quantity: "1" },
        ],
      }).success,
    ).toBe(true);

    expect(
      ReservationCreate.safeParse({
        externalOrderId: "ORD-1001",
        items: [
          { variantId: v1, quantity: "1" },
          { variantId: v1, quantity: "2" },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects non-positive quantities, spaces in externalOrderId, and oversized items", () => {
    expect(
      ReservationCreate.safeParse({
        externalOrderId: "ORD 1001",
        items: [{ variantId: v1, quantity: "1" }],
      }).success,
    ).toBe(false);
    expect(
      ReservationCreate.safeParse({
        externalOrderId: "ORD-1",
        items: [{ variantId: v1, quantity: "0" }],
      }).success,
    ).toBe(false);
    expect(
      ReservationCreate.safeParse({
        externalOrderId: "ORD-1",
        items: [{ variantId: v1, quantity: "-1" }],
      }).success,
    ).toBe(false);
    expect(
      ReservationCreate.safeParse({
        externalOrderId: "ORD-1",
        items: [{ variantId: v1, quantity: "1.2345" }],
      }).success,
    ).toBe(false);

    const tooMany = Array.from({ length: MAX_RESERVATION_ITEMS + 1 }, (_, i) => ({
      variantId: `0190f5a4-0000-7000-8000-${String(i + 1).padStart(12, "0")}`,
      quantity: "1",
    }));
    expect(
      ReservationCreate.safeParse({ externalOrderId: "ORD-1", items: tooMany }).success,
    ).toBe(false);
  });
});

describe("ReservationFulfill", () => {
  it("accepts optional warehouseId and rejects duplicate variants", () => {
    expect(
      ReservationFulfill.safeParse({
        externalReference: "SHIP-1",
        warehouseId: wh,
        items: [{ variantId: v1, quantity: "1.250" }],
      }).success,
    ).toBe(true);

    expect(
      ReservationFulfill.safeParse({
        externalReference: "SHIP-1",
        items: [
          { variantId: v1, quantity: "1" },
          { variantId: v1, quantity: "2" },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("ReservationCancel", () => {
  it("accepts empty object or valid reasonCode/note", () => {
    expect(ReservationCancel.safeParse({}).success).toBe(true);
    expect(
      ReservationCancel.safeParse({
        reasonCode: "CUSTOMER_REQUEST",
        note: "Order cancelled by buyer",
      }).success,
    ).toBe(true);
    expect(
      ReservationCancel.safeParse({ reasonCode: "bad code!" }).success,
    ).toBe(false);
  });
});
