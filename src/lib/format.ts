import { format, formatDistanceToNow } from "date-fns";

/**
 * Format an exact decimal quantity string (e.g. "1250.000") with thousand
 * separators on the integer part while keeping exact fractional digits without
 * converting to JS floats.
 */
export function formatQuantityDisplay(
  value: string | null | undefined,
  unitCode?: string | null,
): string {
  if (value === null || value === undefined || value === "") return "—";
  const trimmed = value.trim();
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) return unitCode ? `${trimmed} ${unitCode}` : trimmed;

  const [, sign, whole, fraction] = match;
  const formattedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const numberPart = fraction !== undefined
    ? `${sign ?? ""}${formattedWhole}.${fraction}`
    : `${sign ?? ""}${formattedWhole}`;

  return unitCode ? `${numberPart} ${unitCode}` : numberPart;
}

/**
 * Format an exact decimal currency string (e.g. "1250.50") with currency code
 * and thousands separators, using pure string manipulation (zero floats).
 */
export function formatMoneyDisplay(
  value: string | null | undefined,
  currencyCode?: string | null,
): string {
  if (value === null || value === undefined || value === "") return "—";
  const trimmed = value.trim();
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) return currencyCode ? `${currencyCode} ${trimmed}` : trimmed;

  const [, sign, whole, fraction] = match;
  const formattedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const numberPart = fraction !== undefined
    ? `${sign ?? ""}${formattedWhole}.${fraction}`
    : `${sign ?? ""}${formattedWhole}`;

  return currencyCode ? `${currencyCode.toUpperCase()} ${numberPart}` : numberPart;
}

export function formatDateTime(
  iso: string | null | undefined,
  timeZone?: string,
): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(date);
    } catch {
      // Fallback to local formatting if timezone is invalid.
    }
  }
  return format(date, "MMM dd, yyyy HH:mm");
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return formatDistanceToNow(date, { addSuffix: true });
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}
