import { describe, expect, it } from "vitest";
import {
  ImportBatchCreate,
  ImportBatchExecute,
  ImportBatchListQuery,
  ImportBatchOptions,
} from "@/modules/imports/schemas";

const variantId = "0190f5a4-0000-7000-8000-000000000001";
const warehouseId = "0190f5a4-0000-7000-8000-000000000002";

describe("ImportBatchOptions", () => {
  it("applies default flags when omitted", () => {
    const parsed = ImportBatchOptions.parse({});
    expect(parsed).toEqual({
      upsertMappings: true,
      syncStoreProducts: true,
      importOpeningStock: true,
      skipExistingOpeningStock: true,
      failOnWarnings: false,
    });
  });

  it("rejects unknown option keys", () => {
    const res = ImportBatchOptions.safeParse({ unknownFlag: true });
    expect(res.success).toBe(false);
  });
});

describe("ImportBatchCreate", () => {
  it("defaults dryRun to true and validates items bounds", () => {
    const valid = ImportBatchCreate.safeParse({
      items: [
        {
          rawPayload: { _id: "65f1a2b3c4d5e6f708090a1b", name: "Tea", sellPrice: 120 },
          variantId,
        },
      ],
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.dryRun).toBe(true);
    }

    expect(ImportBatchCreate.safeParse({ items: [] }).success).toBe(false);
    expect(
      ImportBatchCreate.safeParse({
        items: [{ rawPayload: {}, extra: "nope" }],
      }).success,
    ).toBe(false);
  });

  it("validates UUIDs on variantId, warehouseId, and defaultWarehouseId", () => {
    expect(
      ImportBatchCreate.safeParse({
        defaultWarehouseId: warehouseId,
        items: [{ rawPayload: { _id: "abc" }, variantId, warehouseId }],
      }).success,
    ).toBe(true);

    expect(
      ImportBatchCreate.safeParse({
        defaultWarehouseId: "not-a-uuid",
        items: [{ rawPayload: { _id: "abc" } }],
      }).success,
    ).toBe(false);
  });
});

describe("ImportBatchExecute", () => {
  it("accepts empty object and optional itemOverrides", () => {
    expect(ImportBatchExecute.safeParse({}).success).toBe(true);
    expect(
      ImportBatchExecute.safeParse({
        defaultWarehouseId: warehouseId,
        itemOverrides: [
          {
            externalProductId: "65f1a2b3c4d5e6f708090a1b",
            variantId,
            openingStockOverride: "15.500",
          },
        ],
      }).success,
    ).toBe(true);

    expect(ImportBatchExecute.safeParse({ unknown: 1 }).success).toBe(false);
  });
});

describe("ImportBatchListQuery", () => {
  it("parses dryRun string booleans and status enums", () => {
    const parsed = ImportBatchListQuery.parse({
      dryRun: "true",
      status: "COMPLETED",
      limit: "10",
    });
    expect(parsed.dryRun).toBe(true);
    expect(parsed.status).toBe("COMPLETED");
    expect(parsed.limit).toBe(10);

    expect(ImportBatchListQuery.safeParse({ dryRun: "yes" }).success).toBe(false);
    expect(ImportBatchListQuery.safeParse({ status: "UNKNOWN" }).success).toBe(false);
  });
});
