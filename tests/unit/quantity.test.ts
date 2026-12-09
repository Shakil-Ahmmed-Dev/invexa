import { describe, expect, it } from "vitest";
import { formatQuantity, parseQuantity } from "@/lib/quantity";

describe("quantity", () => {
  it("parses valid base-unit quantities", () => {
    expect(parseQuantity("1.5").toString()).toBe("1.5");
    expect(parseQuantity("1000").toString()).toBe("1000");
    expect(parseQuantity("0.001").toString()).toBe("0.001");
  });

  it("formats to three decimal places", () => {
    expect(formatQuantity(parseQuantity("1.5"))).toBe("1.500");
    expect(formatQuantity(parseQuantity("2"))).toBe("2.000");
  });

  it("rejects more than three fractional digits", () => {
    expect(() => parseQuantity("1.2345")).toThrow();
  });

  it("rejects non-numeric input", () => {
    expect(() => parseQuantity("1e3")).toThrow();
    expect(() => parseQuantity("1,000")).toThrow();
    expect(() => parseQuantity("  ")).toThrow();
  });
});
