/**
 * Money helpers. Amounts are stored as signed integer minor units (BIGINT) and
 * interpreted with an ISO 4217 currency. Never use JavaScript floating point
 * for money.
 */

/** ISO 4217 minor-unit exponents that differ from the common default of 2. */
const CURRENCY_EXPONENTS: Record<string, number> = {
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  UGX: 0,
  UYI: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
  CLF: 4,
};

export function normalizeCurrency(currency: string): string {
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new Error(`Invalid ISO 4217 currency code: ${currency}`);
  }
  return code;
}

export function currencyExponent(currency: string): number {
  return CURRENCY_EXPONENTS[normalizeCurrency(currency)] ?? 2;
}

/**
 * Convert an exact decimal string (e.g. "1234.50") into integer minor units.
 * Rejects values with more fractional digits than the currency allows rather
 * than rounding silently.
 */
export function decimalStringToMinorUnits(value: string, currency: string): bigint {
  const code = normalizeCurrency(currency);
  const exponent = currencyExponent(code);
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) {
    throw new Error(`Invalid decimal amount: ${value}`);
  }
  const [, sign, whole, fraction = ""] = match;
  if (fraction.length > exponent) {
    throw new Error(
      `Amount ${value} has more than ${exponent} fractional digits for ${code}`,
    );
  }
  const paddedFraction = fraction.padEnd(exponent, "0");
  const minor = BigInt(whole) * 10n ** BigInt(exponent) + BigInt(paddedFraction || "0");
  return sign === "-" ? -minor : minor;
}

/**
 * Render integer minor units as an exact decimal string (e.g. 123450n -> "1234.50").
 */
export function minorUnitsToDecimalString(minorUnits: bigint, currency: string): string {
  const code = normalizeCurrency(currency);
  const exponent = currencyExponent(code);
  if (exponent === 0) return minorUnits.toString();

  const negative = minorUnits < 0n;
  const absolute = negative ? -minorUnits : minorUnits;
  const divisor = 10n ** BigInt(exponent);
  const whole = absolute / divisor;
  const fraction = (absolute % divisor).toString().padStart(exponent, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}
