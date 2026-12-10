"use client";

import * as React from "react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";

export function validateQuantityString(
  raw: string,
  options: { allowNegative?: boolean; allowZero?: boolean } = {},
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Quantity is required.";

  const pattern = options.allowNegative
    ? /^-?\d{1,15}(?:\.\d{1,3})?$/
    : /^\d{1,15}(?:\.\d{1,3})?$/;

  if (!pattern.test(trimmed)) {
    return options.allowNegative
      ? "Enter a decimal with up to 15 integer and 3 fractional digits."
      : "Enter a positive decimal with up to 15 integer and 3 fractional digits.";
  }

  if (!options.allowZero && !/[1-9]/.test(trimmed)) {
    return "Quantity cannot be zero.";
  }

  return null;
}

export function QuantityInput({
  id,
  value,
  onChange,
  unitCode,
  placeholder = "0.000",
  disabled = false,
  invalid = false,
  allowNegative = false,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  unitCode?: string | null;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  allowNegative?: boolean;
}) {
  return (
    <InputGroup>
      <InputGroupInput
        id={id}
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        className="font-mono tabular-nums"
      />
      {unitCode ? (
        <InputGroupAddon align="inline-end">
          <InputGroupText className="font-mono text-xs">{unitCode}</InputGroupText>
        </InputGroupAddon>
      ) : null}
      {allowNegative ? null : null}
    </InputGroup>
  );
}
