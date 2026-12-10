import { describe, expect, it } from "vitest";
import {
  getErpAdapter,
  listErpAdapters,
  previewErpPayload,
  requireErpAdapter,
} from "@/modules/erp/adapters/registry";
import { ErpProductMappingBulkUpsert } from "@/modules/erp/schemas";

describe("ERP adapters & payload normalization", () => {
  it("lists grahok and pustidhara adapters and resolves aliases case-insensitively", () => {
    const adapters = listErpAdapters();
    expect(adapters.map((a) => a.erpKey)).toEqual(["grahok", "pustidhara"]);

    const grahok = getErpAdapter("GRAHOK");
    expect(grahok?.descriptor.erpKey).toBe("grahok");
    expect(grahok?.descriptor.defaultCurrency).toBe("BDT");

    const pustiCanonical = getErpAdapter("pustidhara");
    const pustiAlias = getErpAdapter("Pushtidhara");
    expect(pustiCanonical?.descriptor.erpKey).toBe("pustidhara");
    expect(pustiAlias?.descriptor.erpKey).toBe("pustidhara");

    expect(() => requireErpAdapter("unknown-erp")).toThrowError(
      expect.objectContaining({
        status: 404,
        code: "ERP_ADAPTER_NOT_FOUND",
      }),
    );
  });

  it("normalizes MongoDB Product documents with Extended JSON and BDT minor units", () => {
    const res = previewErpPayload("grahok", {
      kind: "product",
      payload: {
        _id: { $oid: "65f1a2b3c4d5e6f7a8b9c0d1" },
        name: "  Organic Honey 500g  ",
        purchasePrice: 320.5,
        sellPrice: 450.25,
        inStock: 18,
      },
    });

    expect(res.valid).toBe(true);
    expect(res.issues).toEqual([]);
    expect(res.normalized).toEqual({
      externalProductId: "65f1a2b3c4d5e6f7a8b9c0d1",
      name: "Organic Honey 500g",
      sellPriceDecimal: "450.25",
      sellPriceMinorUnits: "45025",
      currency: "BDT",
      purchasePriceDecimal: "320.5",
      openingStockQuantity: "18.000",
      rawInStock: "18",
      externalSku: null,
      barcode: null,
    });
  });

  it("flags negative legacy inStock as WARNING with null openingStockQuantity", () => {
    const res = previewErpPayload("pushtidhara", {
      kind: "product",
      payload: {
        _id: "65f1a2b3c4d5e6f7a8b9c0d2",
        name: "Black Seed Oil",
        purchasePrice: 200,
        sellPrice: 350,
        inStock: -4,
      },
    });

    expect(res.erpKey).toBe("pustidhara");
    expect(res.valid).toBe(true);
    expect(res.issues).toEqual([
      expect.objectContaining({
        severity: "WARNING",
        code: "NEGATIVE_OPENING_STOCK",
        field: "inStock",
      }),
    ]);
    expect(res.normalized).toMatchObject({
      externalProductId: "65f1a2b3c4d5e6f7a8b9c0d2",
      openingStockQuantity: null,
      rawInStock: "-4",
      sellPriceMinorUnits: "35000",
    });
  });

  it("rejects invalid product payloads with ERROR issues", () => {
    const res = previewErpPayload("grahok", {
      kind: "product",
      payload: {
        _id: "",
        name: "   ",
        sellPrice: "12.345",
        inStock: "1.2345",
      },
    });

    expect(res.valid).toBe(false);
    expect(res.normalized).toBeNull();
    const codes = res.issues.map((i) => i.code);
    expect(codes).toContain("MISSING_EXTERNAL_PRODUCT_ID");
    expect(codes).toContain("MISSING_PRODUCT_NAME");
    expect(codes).toContain("INVALID_SELL_PRICE");
    expect(codes).toContain("INVALID_STOCK_QUANTITY");
  });

  it("maps all 6 Grahok/Pushtidhara order statuses and normalizes populated/unpopulated items", () => {
    const adapter = requireErpAdapter("grahok");
    expect(adapter.mapOrderStatus("Pending")).toBe("RESERVE");
    expect(adapter.mapOrderStatus("On Hold")).toBe("RESERVE");
    expect(adapter.mapOrderStatus("Confirmed")).toBe("RESERVE");
    expect(adapter.mapOrderStatus("Shipped")).toBe("FULFILL");
    expect(adapter.mapOrderStatus("Delivered")).toBe("FULFILL");
    expect(adapter.mapOrderStatus("Cancelled")).toBe("CANCEL");
    expect(adapter.mapOrderStatus("Archived")).toBeNull();

    const preview = previewErpPayload("grahok", {
      kind: "order",
      payload: {
        _id: "order-001",
        invoiceNumber: "INV-1001",
        cnNumber: "SF-8899",
        orderStatus: "Confirmed",
        shippingMethod: "Steadfast",
        entrySource: "Facebook",
        orderDate: { $date: "2026-12-09T10:30:00.000Z" },
        products: [
          {
            product: { _id: "prod-1", name: "Honey" },
            quantity: 2,
            purchasePrice: 300,
            sellPrice: 450,
            discount: 20,
          },
          {
            product: { $oid: "prod-2" },
            quantity: "1.5",
          },
        ],
      },
    });

    expect(preview.valid).toBe(true);
    expect(preview.normalized).toEqual({
      externalOrderId: "order-001",
      invoiceNumber: "INV-1001",
      cnNumber: "SF-8899",
      rawStatus: "Confirmed",
      action: "RESERVE",
      shippingMethod: "Steadfast",
      entrySource: "Facebook",
      orderDate: "2026-12-09T10:30:00.000Z",
      items: [
        {
          externalProductId: "prod-1",
          quantity: "2.000",
          sellPriceDecimal: "450",
          purchasePriceDecimal: "300",
          discountDecimal: "20",
        },
        {
          externalProductId: "prod-2",
          quantity: "1.500",
          sellPriceDecimal: null,
          purchasePriceDecimal: null,
          discountDecimal: null,
        },
      ],
    });
  });

  it("rejects empty order items and unknown statuses", () => {
    const res = previewErpPayload("pustidhara", {
      kind: "order",
      payload: {
        _id: "order-bad",
        orderStatus: "Returned",
        products: [],
      },
    });

    expect(res.valid).toBe(false);
    expect(res.normalized).toBeNull();
    expect(res.issues.map((i) => i.code)).toEqual([
      "UNKNOWN_ORDER_STATUS",
      "EMPTY_ORDER_ITEMS",
    ]);
  });

  it("rejects duplicate externalProductId entries in bulk upsert schema", () => {
    const parsed = ErpProductMappingBulkUpsert.safeParse({
      items: [
        {
          externalProductId: "mongo-1",
          variantId: "00000000-0000-4000-8000-000000000001",
        },
        {
          externalProductId: "mongo-1",
          variantId: "00000000-0000-4000-8000-000000000002",
        },
      ],
    });
    expect(parsed.success).toBe(false);
  });
});
