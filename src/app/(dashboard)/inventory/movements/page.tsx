import { Suspense } from "react";
import { MovementsView } from "@/components/features/inventory/movements-view";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";

export default function MovementsPage() {
  return (
    <Suspense fallback={<DataTableSkeleton rows={6} columns={6} />}>
      <MovementsView />
    </Suspense>
  );
}
