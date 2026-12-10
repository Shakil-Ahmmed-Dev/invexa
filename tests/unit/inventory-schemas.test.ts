import { describe, expect, it } from "vitest";
import {
  StockAdjustmentCreate,
  WarehouseTransferCreate,
} from "@/modules/inventory/schemas";

const variantId = "0190f5a4-0000-7000-8000-000000000001";
const a = "0190f5a4-0000-7000-8000-00000000000a";
const b = "0190f5a4-0000-7000-8000-00000000000b";

describe("StockAdjustmentCreate", () => {
  const parse = (movementType: string, quantityDelta: string) =>
    StockAdjustmentCreate.safeParse({ variantId, movementType, quantityDelta });

  it("accepts signed decimals with up to 3 fractional digits", () => {
    expect(parse("ADJUSTMENT", "-1.25").success).toBe(true);
    expect(parse("CORRECTION", "999999999999999.999").success).toBe(true);
  });

  it("rejects zero, excess precision and out-of-range values", () => {
    expect(parse("ADJUSTMENT", "0.000").success).toBe(false);
    expect(parse("ADJUSTMENT", "1.2345").success).toBe(false);
    expect(parse("ADJUSTMENT", "1000000000000000").success).toBe(false);
    expect(parse("ADJUSTMENT", "1e3").success).toBe(false);
  });

  it("enforces direction for OPENING and WRITE_OFF", () => {
    expect(parse("OPENING", "-1").success).toBe(false);
    expect(parse("WRITE_OFF", "1").success).toBe(false);
    expect(parse("WRITE_OFF", "-1").success).toBe(true);
  });

  it("does not accept system movement types", () => {
    expect(parse("FULFILLMENT", "-1").success).toBe(false);
    expect(parse("TRANSFER_IN", "1").success).toBe(false);
  });
});

describe("WarehouseTransferCreate", () => {
  it("requires distinct warehouses and a positive quantity", () => {
    const base = { variantId, fromWarehouseId: a, toWarehouseId: b, quantity: "1" };
    expect(WarehouseTransferCreate.safeParse(base).success).toBe(true);
    expect(WarehouseTransferCreate.safeParse({ ...base, toWarehouseId: a }).success).toBe(false);
    expect(WarehouseTransferCreate.safeParse({ ...base, quantity: "0" }).success).toBe(false);
    expect(WarehouseTransferCreate.safeParse({ ...base, quantity: "-1" }).success).toBe(false);
  });
});
