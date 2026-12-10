import { StoreProductListQuery } from "@/modules/catalog/schemas";
import { listStoreProducts } from "@/modules/catalog/store-products";
import { handleApi, jsonResponse, readQuery } from "@/server/http";
import { requireIntegration } from "@/server/integration-auth";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const { store } = await requireIntegration(request, {
      requestId,
      scope: "catalog:read",
      rateLimitBucket: "integration_general",
    });
    const query = readQuery(request, StoreProductListQuery);
    return jsonResponse(await listStoreProducts(store.id, query), {
      requestId,
    });
  });
}
