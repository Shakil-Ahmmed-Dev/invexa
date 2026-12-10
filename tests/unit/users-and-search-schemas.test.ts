import { describe, expect, it } from "vitest";
import { VariantSearchQuery } from "@/modules/catalog/schemas";
import { StockBalanceListQuery } from "@/modules/inventory/schemas";
import { UserCreate, UserListQuery, UserUpdate } from "@/modules/users/schemas";

describe("11A prerequisite schemas", () => {
  it("validates VariantSearchQuery filters", () => {
    const parsed = VariantSearchQuery.parse({
      q: "  SKU-100  ",
      status: "ACTIVE",
      limit: "25",
    });
    expect(parsed.q).toBe("SKU-100");
    expect(parsed.status).toBe("ACTIVE");
    expect(parsed.limit).toBe(25);
  });

  it("validates StockBalanceListQuery filters", () => {
    const parsed = StockBalanceListQuery.parse({
      q: "rice",
      trackingMode: "WAREHOUSE",
      limit: "50",
    });
    expect(parsed.trackingMode).toBe("WAREHOUSE");
    expect(parsed.limit).toBe(50);
  });

  it("normalizes UserCreate email and defaults role and mustChangePassword", () => {
    const parsed = UserCreate.parse({
      name: "Staff Member",
      email: "  Staff@Invexa.Example ",
      password: "Password123!",
    });
    expect(parsed.email).toBe("staff@invexa.example");
    expect(parsed.role).toBe("VIEWER");
    expect(parsed.mustChangePassword).toBe(true);
  });

  it("rejects empty UserUpdate payload", () => {
    expect(() => UserUpdate.parse({})).toThrow();
  });

  it("validates UserListQuery role filter", () => {
    const parsed = UserListQuery.parse({ role: "STORE_MANAGER", q: "ops" });
    expect(parsed.role).toBe("STORE_MANAGER");
    expect(parsed.q).toBe("ops");
  });
});
