import { describe, expect, it } from "vitest";
import {
  convertFromBaseQuantity,
  convertToBaseQuantity,
  formatQuantity,
  parseQuantity,
} from "@/lib/quantity";

describe("unit conversions", () => {
  it("converts unit quantities into the base unit", () => {
    const boxes = parseQuantity("2");
    const factor = parseQuantity("12");
    expect(formatQuantity(convertToBaseQuantity(boxes, factor))).toBe("24.000");
  });

  it("converts base quantities into another unit", () => {
    const base = parseQuantity("24");
    const factor = parseQuantity("12");
    expect(formatQuantity(convertFromBaseQuantity(base, factor))).toBe("2.000");
  });

  it("handles fractional factors exactly", () => {
    const base = parseQuantity("1");
    const factor = parseQuantity("0.125");
    expect(formatQuantity(convertFromBaseQuantity(base, factor))).toBe("8.000");
  });

  it("refuses conversions that would need rounding", () => {
    expect(() =>
      convertFromBaseQuantity(parseQuantity("1"), parseQuantity("3")),
    ).toThrow(/cannot be represented/);
  });

  it("rejects non-positive factors when dividing", () => {
    expect(() =>
      convertFromBaseQuantity(parseQuantity("1"), parseQuantity("0")),
    ).toThrow(/positive/);
  });
});
