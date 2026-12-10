import { Suspense } from "react";
import { StoreWorkspace } from "@/components/features/stores/store-workspace";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";

async function StoreDetailGate({
  params,
}: {
  params: Promise<{ storeId: string }>;
}) {
  const { storeId } = await params;
  return <StoreWorkspace storeId={storeId} />;
}

export default function StoreDetailPage({
  params,
}: {
  params: Promise<{ storeId: string }>;
}) {
  return (
    <Suspense fallback={<DataTableSkeleton rows={5} columns={4} />}>
      <StoreDetailGate params={params} />
    </Suspense>
  );
}
