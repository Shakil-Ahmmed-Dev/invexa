import { describe, expect, it } from "vitest";
import {
  currencyExponent,
  decimalStringToMinorUnits,
  minorUnitsToDecimalString,
} from "@/lib/money";

describe("money", () => {
  it("parses and renders BDT (2 decimals)", () => {
    expect(decimalStringToMinorUnits("1234.50", "bdt")).toBe(123450n);
    expect(minorUnitsToDecimalString(123450n, "BDT")).toBe("1234.50");
  });

  it("handles zero-decimal currencies", () => {
    expect(currencyExponent("JPY")).toBe(0);
    expect(decimalStringToMinorUnits("500", "JPY")).toBe(500n);
    expect(minorUnitsToDecimalString(500n, "JPY")).toBe("500");
  });

  it("handles three-decimal currencies", () => {
    expect(decimalStringToMinorUnits("1.234", "KWD")).toBe(1234n);
    expect(minorUnitsToDecimalString(1234n, "KWD")).toBe("1.234");
  });

  it("rejects excess fractional digits instead of rounding", () => {
    expect(() => decimalStringToMinorUnits("1.234", "USD")).toThrow();
    expect(() => decimalStringToMinorUnits("1.5", "JPY")).toThrow();
  });

  it("supports negative amounts", () => {
    expect(minorUnitsToDecimalString(-123450n, "BDT")).toBe("-1234.50");
    expect(decimalStringToMinorUnits("-1234.50", "BDT")).toBe(-123450n);
  });

  it("rejects malformed input", () => {
    expect(() => decimalStringToMinorUnits("1,000.00", "USD")).toThrow();
    expect(() => decimalStringToMinorUnits("abc", "USD")).toThrow();
  });
});
