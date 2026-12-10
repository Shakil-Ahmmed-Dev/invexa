import { Suspense } from "react";
import { ProductDetailView } from "@/components/features/catalog/product-detail";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";

async function ProductDetailGate({
  params,
}: {
  params: Promise<{ productId: string }>;
}) {
  const { productId } = await params;
  return <ProductDetailView productId={productId} />;
}

export default function ProductDetailPage({
  params,
}: {
  params: Promise<{ productId: string }>;
}) {
  return (
    <Suspense fallback={<DataTableSkeleton rows={5} columns={4} />}>
      <ProductDetailGate params={params} />
    </Suspense>
  );
}
