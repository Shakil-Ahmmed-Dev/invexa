import { getEffectiveProduct } from "@/modules/catalog/store-products";
import { handleApi, jsonResponse, readUuidParam } from "@/server/http";
import { requireIntegration } from "@/server/integration-auth";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ variantId: string }> },
) {
  const { variantId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const { store } = await requireIntegration(request, {
      requestId,
      scope: "catalog:read",
      rateLimitBucket: "integration_general",
    });
    return jsonResponse(
      await getEffectiveProduct(
        store.id,
        readUuidParam(variantId, "variantId"),
      ),
      { requestId },
    );
  });
}
