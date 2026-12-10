import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiProblemError, apiFetch, buildQueryString } from "@/lib/api-client";
import { formatMoneyDisplay, formatQuantityDisplay, slugify } from "@/lib/format";

describe("frontend formatting utilities", () => {
  it("formats quantities without float precision loss", () => {
    expect(formatQuantityDisplay("1234567.890", "KG")).toBe("1,234,567.890 KG");
    expect(formatQuantityDisplay("-25.500")).toBe("-25.500");
    expect(formatQuantityDisplay(null)).toBe("—");
  });

  it("formats exact currency strings without float math", () => {
    expect(formatMoneyDisplay("1250000.50", "bdt")).toBe("BDT 1,250,000.50");
    expect(formatMoneyDisplay("9999", "JPY")).toBe("JPY 9,999");
    expect(formatMoneyDisplay(undefined, "BDT")).toBe("—");
  });

  it("slugifies names cleanly", () => {
    expect(slugify("Basmati Rice 5kg (Premium)")).toBe("basmati-rice-5kg-premium");
  });
});

describe("apiFetch & buildQueryString", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("builds query string skipping empty values", () => {
    expect(
      buildQueryString({ q: "rice", empty: "", missing: undefined, limit: 25 }),
    ).toBe("?q=rice&limit=25");
  });

  it("parses RFC 9457 problem+json responses into ApiProblemError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            title: "Insufficient stock",
            status: 409,
            code: "INSUFFICIENT_STOCK",
            detail: "Requested quantity exceeds available stock.",
            requestId: "01JABC",
          }),
          {
            status: 409,
            headers: {
              "content-type": "application/problem+json",
              "x-request-id": "01JABC",
            },
          },
        ),
      ),
    );

    await expect(apiFetch("/api/v1/inventory/movements")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ApiProblemError &&
        err.status === 409 &&
        err.code === "INSUFFICIENT_STOCK" &&
        err.requestId === "01JABC",
    );
  });
});
