import { resolveExternalProducts } from "@/modules/erp/mappings";
import { ErpProductMappingResolveRequest } from "@/modules/erp/schemas";
import { handleApi, jsonResponse, readJsonBody } from "@/server/http";
import { requireIntegration } from "@/server/integration-auth";

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const { client } = await requireIntegration(request, {
      requestId,
      scope: "catalog:read",
      rateLimitBucket: "integration_general",
    });
    const body = await readJsonBody(request, ErpProductMappingResolveRequest);
    return jsonResponse(
      await resolveExternalProducts(client.id, body.externalProductIds),
      { requestId },
    );
  });
}
