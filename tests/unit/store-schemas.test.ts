import { describe, expect, it } from "vitest";
import {
  StoreCreate,
  StoreSettingsUpdate,
  StoreWarehouseGrant,
  WarehouseCreate,
} from "@/modules/stores/schemas";

describe("store schemas", () => {
  it("normalises currency codes and rejects unknown ones", () => {
    expect(StoreSettingsUpdate.parse({ currencyCode: "usd" }).currencyCode).toBe("USD");
    expect(StoreSettingsUpdate.safeParse({ currencyCode: "ZZZ" }).success).toBe(false);
    expect(StoreSettingsUpdate.safeParse({ currencyCode: "US" }).success).toBe(false);
  });

  it("accepts IANA time zones only", () => {
    expect(StoreSettingsUpdate.safeParse({ timezone: "Asia/Dhaka" }).success).toBe(true);
    expect(StoreSettingsUpdate.safeParse({ timezone: "Mars/Olympus" }).success).toBe(false);
  });

  it("bounds the automatic reservation TTL", () => {
    expect(
      StoreSettingsUpdate.safeParse({ automaticReservationTtlSeconds: 30 }).success,
    ).toBe(false);
    expect(
      StoreSettingsUpdate.safeParse({ automaticReservationTtlSeconds: 3600 }).success,
    ).toBe(true);
  });

  it("rejects unknown fields", () => {
    expect(
      StoreCreate.safeParse({ name: "A", slug: "a", status: "ARCHIVED" }).success,
    ).toBe(false);
    expect(StoreWarehouseGrant.safeParse({ revokedAt: null }).success).toBe(false);
  });

  it("uppercases warehouse codes", () => {
    expect(WarehouseCreate.parse({ name: "Main", code: "dhk-01" }).code).toBe("DHK-01");
    expect(WarehouseCreate.safeParse({ name: "Main", code: "dhk 01" }).success).toBe(false);
  });
});
