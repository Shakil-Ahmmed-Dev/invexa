import Decimal from "decimal.js";

/**
 * Quantity helpers. Quantities are stored as NUMERIC(18,3) in a canonical base
 * unit. All arithmetic must use decimal.js; never parse quantities into JS
 * floats.
 */

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export const QUANTITY_SCALE = 3;
export const QUANTITY_MAX_DECIMAL_PLACES = QUANTITY_SCALE;

const QUANTITY_PATTERN = /^-?\d+(?:\.\d{1,3})?$/;

export function parseQuantity(value: string): Decimal {
  const trimmed = value.trim();
  if (!QUANTITY_PATTERN.test(trimmed)) {
    throw new Error(
      `Invalid quantity "${value}": must be a decimal with at most ${QUANTITY_SCALE} fractional digits`,
    );
  }
  return new Decimal(trimmed);
}

export function formatQuantity(value: Decimal): string {
  return value.toFixed(QUANTITY_SCALE);
}

export function addQuantities(a: Decimal, b: Decimal): Decimal {
  return a.plus(b);
}

export function subtractQuantities(a: Decimal, b: Decimal): Decimal {
  return a.minus(b);
}
