"use client";

import * as React from "react";
import { IconCheck, IconCopy } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

export function CopyButton({
  value,
  label = "Copy",
  variant = "ghost",
  size = "icon-xs",
}: {
  value: string;
  label?: string;
  variant?: "ghost" | "outline" | "secondary";
  size?: "icon-xs" | "icon-sm" | "xs" | "sm";
}) {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.add({
        type: "success",
        title: "Copied to clipboard",
      });
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.add({
        type: "error",
        title: "Copy failed",
        description: "Clipboard access is unavailable in this browser.",
      });
    }
  }, [value]);

  const isIconOnly = size === "icon-xs" || size === "icon-sm";

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      onClick={handleCopy}
      aria-label={label}
    >
      {copied ? (
        <IconCheck data-icon={isIconOnly ? undefined : "inline-start"} />
      ) : (
        <IconCopy data-icon={isIconOnly ? undefined : "inline-start"} />
      )}
      {isIconOnly ? null : copied ? "Copied" : label}
    </Button>
  );
}
