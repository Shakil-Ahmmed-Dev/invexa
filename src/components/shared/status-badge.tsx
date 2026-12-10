import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type StatusTone = "success" | "warning" | "info" | "danger" | "neutral";

const TONE_CLASSES: Record<StatusTone, string> = {
  success:
    "border-transparent bg-status-success-muted text-status-success-foreground",
  warning:
    "border-transparent bg-status-warning-muted text-status-warning-foreground",
  info: "border-transparent bg-status-info-muted text-status-info-foreground",
  danger:
    "border-transparent bg-status-danger-muted text-status-danger-foreground",
  neutral: "border-border bg-muted text-muted-foreground",
};

const STATUS_TONE_MAP: Record<string, StatusTone> = {
  ACTIVE: "success",
  OK: "success",
  DELIVERED: "success",
  COMPLETED: "success",
  FULFILLED: "success",
  RESTOCK: "success",
  MATCHED: "success",
  OWNER: "info",
  ADMIN: "info",
  STORE_MANAGER: "info",
  CENTRAL: "info",
  WAREHOUSE: "info",
  PARTIALLY_FULFILLED: "info",
  RUNNING: "info",
  MAPPED: "info",
  AUTOMATIC: "info",
  MANUAL: "neutral",
  DRAFT: "warning",
  PENDING: "warning",
  DEGRADED: "warning",
  WARNING: "warning",
  SKIPPED: "warning",
  ARCHIVED: "neutral",
  CANCELLED: "neutral",
  IGNORED: "neutral",
  VIEWER: "neutral",
  FAILED: "danger",
  DEAD_LETTER: "danger",
  EXPIRED: "danger",
  REVOKED: "danger",
  CRITICAL: "danger",
  WRITE_OFF: "danger",
  ERROR: "danger",
  UNMAPPED: "danger",
  MISMATCHED_VARIANT: "danger",
};

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: string;
  label?: string;
  className?: string;
}) {
  const key = status.toUpperCase();
  const tone = STATUS_TONE_MAP[key] ?? "neutral";
  return (
    <Badge
      variant="outline"
      className={cn(TONE_CLASSES[tone], "font-medium", className)}
    >
      {label ?? status.replaceAll("_", " ")}
    </Badge>
  );
}
