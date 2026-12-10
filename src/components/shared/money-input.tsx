"use client";

import * as React from "react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { currencyExponent, decimalStringToMinorUnits } from "@/lib/money";

export function validateMoneyString(
  raw: string,
  currencyCode: string,
  options: { required?: boolean } = {},
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return options.required ? "Price is required." : null;
  }
  try {
    const minor = decimalStringToMinorUnits(trimmed, currencyCode);
    if (minor < 0n) return "Price cannot be negative.";
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "Invalid price.";
  }
}

export function MoneyInput({
  id,
  value,
  onChange,
  currencyCode,
  placeholder,
  disabled = false,
  invalid = false,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  currencyCode: string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const exponent = React.useMemo(() => {
    try {
      return currencyExponent(currencyCode);
    } catch {
      return 2;
    }
  }, [currencyCode]);

  const computedPlaceholder =
    placeholder ?? (exponent === 0 ? "0" : `0.${"0".repeat(exponent)}`);

  return (
    <InputGroup>
      <InputGroupAddon align="inline-start">
        <InputGroupText className="font-mono text-xs uppercase">
          {currencyCode}
        </InputGroupText>
      </InputGroupAddon>
      <InputGroupInput
        id={id}
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={computedPlaceholder}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        className="font-mono tabular-nums"
      />
    </InputGroup>
  );
}
