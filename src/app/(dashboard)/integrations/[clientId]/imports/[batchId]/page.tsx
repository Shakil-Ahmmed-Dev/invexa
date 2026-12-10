import { Suspense } from "react";
import { ImportBatchDetailView } from "@/components/features/imports/import-batch-detail";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";

async function ImportBatchGate({
  params,
}: {
  params: Promise<{ clientId: string; batchId: string }>;
}) {
  const { clientId, batchId } = await params;
  return <ImportBatchDetailView clientId={clientId} batchId={batchId} />;
}

export default function ImportBatchPage({
  params,
}: {
  params: Promise<{ clientId: string; batchId: string }>;
}) {
  return (
    <Suspense fallback={<DataTableSkeleton rows={6} columns={5} />}>
      <ImportBatchGate params={params} />
    </Suspense>
  );
}
