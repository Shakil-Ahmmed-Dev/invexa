"use client";

import {
  IconChevronLeft,
  IconChevronRight,
  IconChevronsLeft,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function CursorPagination({
  hasPrev,
  hasNext,
  onFirst,
  onPrev,
  onNext,
  limit,
  onLimitChange,
  itemCount,
  loading = false,
}: {
  hasPrev: boolean;
  hasNext: boolean;
  onFirst: () => void;
  onPrev: () => void;
  onNext: () => void;
  limit: number;
  onLimitChange?: (limit: number) => void;
  itemCount?: number;
  loading?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm text-muted-foreground">
      <div className="flex items-center gap-3">
        {itemCount !== undefined ? (
          <span className="tabular-nums">
            Showing <span className="font-medium text-foreground">{itemCount}</span>{" "}
            {itemCount === 1 ? "row" : "rows"}
          </span>
        ) : null}
        {onLimitChange ? (
          <div className="flex items-center gap-2">
            <span>Rows</span>
            <Select
              value={String(limit)}
              onValueChange={(value) => {
                if (value) onLimitChange(Number(value));
              }}
            >
              <SelectTrigger size="sm" className="w-20">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="25">25</SelectItem>
                  <SelectItem value="50">50</SelectItem>
                  <SelectItem value="100">100</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasPrev || loading}
          onClick={onFirst}
        >
          <IconChevronsLeft data-icon="inline-start" />
          First
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasPrev || loading}
          onClick={onPrev}
        >
          <IconChevronLeft data-icon="inline-start" />
          Previous
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasNext || loading}
          onClick={onNext}
        >
          Next
          <IconChevronRight data-icon="inline-end" />
        </Button>
      </div>
    </div>
  );
}
