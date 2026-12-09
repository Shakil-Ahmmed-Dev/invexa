import Decimal from "decimal.js";
import {
  currencyExponent,
  decimalStringToMinorUnits,
  minorUnitsToDecimalString,
  normalizeCurrency,
} from "@/lib/money";
import { formatQuantity, QUANTITY_SCALE } from "@/lib/quantity";
import type {
  ErpAdapterDescriptorShape,
  ErpFieldMappingRuleShape,
  ErpOrderAction,
  ErpValidationIssueShape,
  NormalizedErpOrderItemShape,
  NormalizedErpOrderShape,
  NormalizedErpProductShape,
} from "../schemas";
import type { ErpAdapter, NormalizationResult } from "./types";

/**
 * Order statuses defined in `constants/orderStatuses.js` in both Grahok and
 * Pushtidhara. Mapped to Invexa's reservation/fulfillment lifecycle.
 */
export const MONGO_ERP_ORDER_STATUS_MAP: Record<string, ErpOrderAction> = {
  Pending: "RESERVE",
  "On Hold": "RESERVE",
  Confirmed: "RESERVE",
  Shipped: "FULFILL",
  Delivered: "FULFILL",
  Cancelled: "CANCEL",
};

export const MONGO_ERP_ORDER_STATUSES = Object.keys(MONGO_ERP_ORDER_STATUS_MAP);

export const MONGO_ERP_SHIPPING_METHODS = [
  "Steadfast",
  "Pathao",
  "Sunderban",
  "Karotoa",
  "Janani",
  "Other",
] as const;

export const MONGO_ERP_ENTRY_SOURCES = [
  "Facebook",
  "Repeat Order",
  "Website (Main) Paid",
  "Website (Main) Unpaid",
  "Grahok Landing",
  "WhatsApp",
  "Mobile Call",
  "Other",
] as const;

const PRODUCT_FIELD_MAPPINGS: ErpFieldMappingRuleShape[] = [
  {
    sourceField: "_id",
    targetField: "erp_product_mappings.external_product_id",
    transform: "extractMongoId (string | { $oid })",
    required: true,
    notes: "Authoritative MongoDB ObjectId key; products have no SKU/barcode fields.",
  },
  {
    sourceField: "name",
    targetField: "products.name / store_products.display_name_override",
    transform: "trim non-empty string",
    required: true,
    notes: "Unique product name in MongoDB.",
  },
  {
    sourceField: "sellPrice",
    targetField: "store_products.price_minor_units",
    transform: "Decimal -> bigint minor units via store currency exponent (BDT=2)",
    required: true,
  },
  {
    sourceField: "purchasePrice",
    targetField: "reference cost (non-authoritative metadata)",
    transform: "Decimal string (validated non-negative when present)",
    required: false,
  },
  {
    sourceField: "inStock",
    targetField: "stock_movements (OPENING)",
    transform: "Decimal scale 3; negative values flagged as warning with null opening stock",
    required: false,
    notes: "Legacy ERPs allowed negative inStock via unguarded $inc.",
  },
];

const ORDER_FIELD_MAPPINGS: ErpFieldMappingRuleShape[] = [
  {
    sourceField: "_id",
    targetField: "reservations.external_order_id",
    transform: "extractMongoId (string | { $oid })",
    required: true,
  },
  {
    sourceField: "orderStatus",
    targetField: "reservation lifecycle action (RESERVE / FULFILL / CANCEL)",
    transform: "exact enum lookup against ORDER_STATUSES",
    required: true,
    notes: "Pending/On Hold/Confirmed -> RESERVE; Shipped/Delivered -> FULFILL; Cancelled -> CANCEL.",
  },
  {
    sourceField: "products[].product",
    targetField: "reservation_items.variant_id (via erp_product_mappings)",
    transform: "extractMongoId (supports ObjectId, { $oid }, or populated { _id })",
    required: true,
  },
  {
    sourceField: "products[].quantity",
    targetField: "reservation_items.reserved_quantity / fulfillment quantity",
    transform: "Decimal positive quantity (NUMERIC(18,3))",
    required: true,
  },
  {
    sourceField: "invoiceNumber",
    targetField: "order metadata / fulfillment external_reference",
    transform: "trimmed string or null",
    required: false,
  },
  {
    sourceField: "cnNumber",
    targetField: "courier consignment reference metadata",
    transform: "trimmed string or null",
    required: false,
  },
  {
    sourceField: "shippingMethod",
    targetField: "order shipping carrier metadata",
    transform: "enum string or null",
    required: false,
  },
  {
    sourceField: "entrySource",
    targetField: "order channel metadata",
    transform: "enum string or null",
    required: false,
  },
  {
    sourceField: "orderDate",
    targetField: "order timestamp metadata",
    transform: "ISO-8601 UTC timestamp (supports Date, string, or { $date })",
    required: false,
  },
];

const VENDOR_ENTRY_FIELD_MAPPINGS: ErpFieldMappingRuleShape[] = [
  {
    sourceField: "_id",
    targetField: "stock_movements.reference_id",
    transform: "extractMongoId (string | { $oid })",
    required: true,
  },
  {
    sourceField: "invoiceNumber",
    targetField: "stock_movements.external_reference",
    transform: "numeric invoice number -> string",
    required: false,
  },
  {
    sourceField: "products[].product",
    targetField: "stock_movements.variant_id (via erp_product_mappings)",
    transform: "extractMongoId",
    required: true,
  },
  {
    sourceField: "products[].quantity",
    targetField: "stock_movements.quantity_delta (ADJUSTMENT / OPENING)",
    transform: "Decimal positive quantity (NUMERIC(18,3))",
    required: true,
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Extract a MongoDB ObjectId string from a plain string, Extended JSON
 * `{ $oid: "..." }`, or a populated Mongoose document `{ _id: ... }`.
 */
export function extractMongoId(value: unknown, depth = 0): string | null {
  if (depth > 2) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (isRecord(value)) {
    if (typeof value.$oid === "string") {
      const trimmed = value.$oid.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    if ("_id" in value && value._id !== undefined) {
      return extractMongoId(value._id, depth + 1);
    }
  }
  return null;
}

function toFiniteDecimal(value: unknown): Decimal | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return new Decimal(value.toString());
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return null;
    return new Decimal(trimmed);
  }
  return null;
}

function optionalTrimmedString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function parseMongoDate(value: unknown): { iso: string | null; invalid: boolean } {
  if (value === undefined || value === null || value === "") {
    return { iso: null, invalid: false };
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? { iso: null, invalid: true }
      : { iso: value.toISOString(), invalid: false };
  }
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime())
      ? { iso: null, invalid: true }
      : { iso: parsed.toISOString(), invalid: false };
  }
  if (isRecord(value) && "$date" in value) {
    return parseMongoDate(value.$date);
  }
  return { iso: null, invalid: true };
}

function hasErrors(issues: ErpValidationIssueShape[]): boolean {
  return issues.some((issue) => issue.severity === "ERROR");
}

export function createMongoErpAdapter(config: {
  erpKey: string;
  displayName: string;
  aliases: string[];
}): ErpAdapter {
  const descriptor: ErpAdapterDescriptorShape = {
    erpKey: config.erpKey,
    displayName: config.displayName,
    aliases: config.aliases,
    sourceSystem: "Next.js + Mongoose (MongoDB)",
    defaultCurrency: "BDT",
    orderStatuses: MONGO_ERP_ORDER_STATUSES,
    orderStatusMap: MONGO_ERP_ORDER_STATUS_MAP,
    shippingMethods: [...MONGO_ERP_SHIPPING_METHODS],
    entrySources: [...MONGO_ERP_ENTRY_SOURCES],
    fieldMappings: {
      product: PRODUCT_FIELD_MAPPINGS,
      order: ORDER_FIELD_MAPPINGS,
      vendorEntry: VENDOR_ENTRY_FIELD_MAPPINGS,
    },
  };

  return {
    descriptor,

    mapOrderStatus(status: string): ErpOrderAction | null {
      return MONGO_ERP_ORDER_STATUS_MAP[status.trim()] ?? null;
    },

    normalizeProduct(
      raw: unknown,
      options?: { currency?: string },
    ): NormalizationResult<NormalizedErpProductShape> {
      const issues: ErpValidationIssueShape[] = [];
      if (!isRecord(raw)) {
        issues.push({
          severity: "ERROR",
          code: "INVALID_PAYLOAD",
          message: "Product payload must be a JSON object.",
        });
        return { valid: false, normalized: null, issues };
      }

      let currency = descriptor.defaultCurrency;
      if (options?.currency !== undefined) {
        try {
          currency = normalizeCurrency(options.currency);
        } catch {
          issues.push({
            severity: "ERROR",
            code: "INVALID_CURRENCY",
            field: "currency",
            message: `Invalid ISO 4217 currency code "${options.currency}".`,
          });
        }
      }

      const externalProductId = extractMongoId(raw._id);
      if (!externalProductId) {
        issues.push({
          severity: "ERROR",
          code: "MISSING_EXTERNAL_PRODUCT_ID",
          field: "_id",
          message: "Product _id (MongoDB ObjectId string or { $oid }) is required.",
        });
      }

      const name = typeof raw.name === "string" ? raw.name.trim() : "";
      if (!name) {
        issues.push({
          severity: "ERROR",
          code: "MISSING_PRODUCT_NAME",
          field: "name",
          message: "Product name is required.",
        });
      }

      const rawSell = raw.sellPrice === undefined || raw.sellPrice === null ? 0 : raw.sellPrice;
      const sellDecimal = toFiniteDecimal(rawSell);
      let sellPriceDecimal = "0";
      let sellPriceMinorUnits: string | null = null;
      if (!sellDecimal || sellDecimal.isNegative()) {
        issues.push({
          severity: "ERROR",
          code: "INVALID_SELL_PRICE",
          field: "sellPrice",
          message: "sellPrice must be a finite non-negative number or numeric string.",
        });
      } else if (!hasErrors(issues.filter((i) => i.code === "INVALID_CURRENCY"))) {
        try {
          const minor = decimalStringToMinorUnits(sellDecimal.toFixed(), currency);
          sellPriceMinorUnits = minor.toString();
          sellPriceDecimal = minorUnitsToDecimalString(minor, currency);
        } catch {
          const exponent = currencyExponent(currency);
          issues.push({
            severity: "ERROR",
            code: "INVALID_SELL_PRICE",
            field: "sellPrice",
            message: `sellPrice exceeds ${exponent} decimal places allowed for ${currency}.`,
          });
        }
      }

      const rawPurchase =
        raw.purchasePrice === undefined || raw.purchasePrice === null
          ? 0
          : raw.purchasePrice;
      const purchaseDecimal = toFiniteDecimal(rawPurchase);
      let purchasePriceDecimal = "0";
      if (!purchaseDecimal) {
        issues.push({
          severity: "ERROR",
          code: "INVALID_PURCHASE_PRICE",
          field: "purchasePrice",
          message: "purchasePrice must be a finite number or numeric string.",
        });
      } else {
        if (purchaseDecimal.isNegative()) {
          issues.push({
            severity: "WARNING",
            code: "NEGATIVE_PURCHASE_PRICE",
            field: "purchasePrice",
            message: "Legacy purchasePrice is negative.",
          });
        }
        purchasePriceDecimal = purchaseDecimal.toFixed();
      }

      const rawStockVal =
        raw.inStock === undefined || raw.inStock === null ? 0 : raw.inStock;
      const stockDecimal = toFiniteDecimal(rawStockVal);
      let rawInStock: string | null = null;
      let openingStockQuantity: string | null = null;
      if (!stockDecimal) {
        rawInStock = raw.inStock === undefined ? null : String(raw.inStock);
        issues.push({
          severity: "ERROR",
          code: "INVALID_STOCK_QUANTITY",
          field: "inStock",
          message: "inStock must be a finite number or numeric string.",
        });
      } else {
        rawInStock = stockDecimal.toFixed();
        if (stockDecimal.decimalPlaces() > QUANTITY_SCALE) {
          issues.push({
            severity: "ERROR",
            code: "INVALID_STOCK_QUANTITY",
            field: "inStock",
            message: `inStock cannot have more than ${QUANTITY_SCALE} fractional digits.`,
          });
        } else if (stockDecimal.isNegative()) {
          issues.push({
            severity: "WARNING",
            code: "NEGATIVE_OPENING_STOCK",
            field: "inStock",
            message:
              "Legacy ERP inStock is negative and cannot be imported directly as opening stock.",
          });
        } else {
          openingStockQuantity = formatQuantity(stockDecimal);
        }
      }

      const valid = !hasErrors(issues);
      return {
        valid,
        normalized:
          valid && externalProductId
            ? {
                externalProductId,
                name,
                sellPriceDecimal,
                sellPriceMinorUnits,
                currency,
                purchasePriceDecimal,
                openingStockQuantity,
                rawInStock,
                externalSku: optionalTrimmedString(raw.sku ?? raw.externalSku),
                barcode: optionalTrimmedString(raw.barcode),
              }
            : null,
        issues,
      };
    },

    normalizeOrder(raw: unknown): NormalizationResult<NormalizedErpOrderShape> {
      const issues: ErpValidationIssueShape[] = [];
      if (!isRecord(raw)) {
        issues.push({
          severity: "ERROR",
          code: "INVALID_PAYLOAD",
          message: "Order payload must be a JSON object.",
        });
        return { valid: false, normalized: null, issues };
      }

      const externalOrderId = extractMongoId(raw._id);
      if (!externalOrderId) {
        issues.push({
          severity: "ERROR",
          code: "MISSING_EXTERNAL_ORDER_ID",
          field: "_id",
          message: "Order _id (MongoDB ObjectId string or { $oid }) is required.",
        });
      }

      let rawStatus = "Pending";
      if (raw.orderStatus !== undefined && raw.orderStatus !== null && raw.orderStatus !== "") {
        if (typeof raw.orderStatus === "string") {
          rawStatus = raw.orderStatus.trim();
        } else {
          rawStatus = String(raw.orderStatus);
        }
      }

      const action = MONGO_ERP_ORDER_STATUS_MAP[rawStatus] ?? null;
      if (!action) {
        issues.push({
          severity: "ERROR",
          code: "UNKNOWN_ORDER_STATUS",
          field: "orderStatus",
          message: `Unsupported orderStatus "${rawStatus}". Expected one of: ${MONGO_ERP_ORDER_STATUSES.join(", ")}.`,
        });
      }

      const items: NormalizedErpOrderItemShape[] = [];
      if (!Array.isArray(raw.products) || raw.products.length === 0) {
        issues.push({
          severity: "ERROR",
          code: "EMPTY_ORDER_ITEMS",
          field: "products",
          message: "Order products array must contain at least one line item.",
        });
      } else {
        raw.products.forEach((entry, index) => {
          if (!isRecord(entry)) {
            issues.push({
              severity: "ERROR",
              code: "INVALID_ORDER_ITEM",
              field: `products[${index}]`,
              message: "Order line item must be an object.",
            });
            return;
          }

          const externalProductId = extractMongoId(entry.product);
          if (!externalProductId) {
            issues.push({
              severity: "ERROR",
              code: "INVALID_ORDER_ITEM_PRODUCT",
              field: `products[${index}].product`,
              message: "Order item product reference (_id or { $oid }) is required.",
            });
          }

          const rawQty =
            entry.quantity === undefined || entry.quantity === null ? 1 : entry.quantity;
          const qtyDecimal = toFiniteDecimal(rawQty);
          let quantity = "0.000";
          if (
            !qtyDecimal ||
            qtyDecimal.lte(0) ||
            qtyDecimal.decimalPlaces() > QUANTITY_SCALE
          ) {
            issues.push({
              severity: "ERROR",
              code: "INVALID_ORDER_ITEM_QUANTITY",
              field: `products[${index}].quantity`,
              message: `Order item quantity must be > 0 with at most ${QUANTITY_SCALE} fractional digits.`,
            });
          } else {
            quantity = formatQuantity(qtyDecimal);
          }

          const parseOptionalAmount = (
            val: unknown,
            fieldName: string,
          ): string | null => {
            if (val === undefined || val === null) return null;
            const dec = toFiniteDecimal(val);
            if (!dec || dec.isNegative()) {
              issues.push({
                severity: "ERROR",
                code: "INVALID_ORDER_ITEM_AMOUNT",
                field: `products[${index}].${fieldName}`,
                message: `Order item ${fieldName} must be a finite non-negative number.`,
              });
              return null;
            }
            return dec.toFixed();
          };

          const sellPriceDecimal = parseOptionalAmount(entry.sellPrice, "sellPrice");
          const purchasePriceDecimal = parseOptionalAmount(
            entry.purchasePrice,
            "purchasePrice",
          );
          const discountDecimal = parseOptionalAmount(entry.discount, "discount");

          if (externalProductId) {
            items.push({
              externalProductId,
              quantity,
              sellPriceDecimal,
              purchasePriceDecimal,
              discountDecimal,
            });
          }
        });
      }

      const parsedDate = parseMongoDate(raw.orderDate);
      if (parsedDate.invalid) {
        issues.push({
          severity: "WARNING",
          code: "INVALID_ORDER_DATE",
          field: "orderDate",
          message: "orderDate could not be parsed as a valid timestamp.",
        });
      }

      const valid = !hasErrors(issues);
      return {
        valid,
        normalized:
          valid && externalOrderId && action
            ? {
                externalOrderId,
                invoiceNumber: optionalTrimmedString(raw.invoiceNumber),
                cnNumber: optionalTrimmedString(raw.cnNumber),
                rawStatus,
                action,
                shippingMethod: optionalTrimmedString(raw.shippingMethod),
                entrySource: optionalTrimmedString(raw.entrySource),
                orderDate: parsedDate.iso,
                items,
              }
            : null,
        issues,
      };
    },
  };
}
