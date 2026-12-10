import { Suspense } from "react";
import { IntegrationClientDetailView } from "@/components/features/integrations/client-detail";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";

async function ClientDetailGate({
  params,
}: {
  params: Promise<{ clientId: string }>;
}) {
  const { clientId } = await params;
  return <IntegrationClientDetailView clientId={clientId} />;
}

export default function IntegrationClientDetailPage({
  params,
}: {
  params: Promise<{ clientId: string }>;
}) {
  return (
    <Suspense fallback={<DataTableSkeleton rows={5} columns={4} />}>
      <ClientDetailGate params={params} />
    </Suspense>
  );
}
