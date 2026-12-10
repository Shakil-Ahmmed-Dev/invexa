import { Suspense } from "react";
import { ReservationDetailView } from "@/components/features/reservations/reservation-detail";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";

async function ReservationDetailGate({
  params,
  searchParams,
}: {
  params: Promise<{ reservationId: string }>;
  searchParams: Promise<{ storeId?: string }>;
}) {
  const [{ reservationId }, { storeId }] = await Promise.all([
    params,
    searchParams,
  ]);
  return (
    <ReservationDetailView
      reservationId={reservationId}
      initialStoreId={storeId}
    />
  );
}

export default function ReservationDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ reservationId: string }>;
  searchParams: Promise<{ storeId?: string }>;
}) {
  return (
    <Suspense fallback={<DataTableSkeleton rows={4} columns={5} />}>
      <ReservationDetailGate params={params} searchParams={searchParams} />
    </Suspense>
  );
}
