import { Suspense } from "react";
import { StockBalancesView } from "@/components/features/inventory/stock-balances-view";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";

export default function InventoryPage() {
  return (
    <Suspense fallback={<DataTableSkeleton rows={6} columns={6} />}>
      <StockBalancesView />
    </Suspense>
  );
}
