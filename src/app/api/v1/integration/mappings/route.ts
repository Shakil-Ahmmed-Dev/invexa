import { listProductMappings } from "@/modules/erp/mappings";
import { ErpProductMappingListQuery } from "@/modules/erp/schemas";
import { handleApi, jsonResponse, readQuery } from "@/server/http";
import { requireIntegration } from "@/server/integration-auth";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const { client } = await requireIntegration(request, {
      requestId,
      scope: "catalog:read",
      rateLimitBucket: "integration_general",
    });
    const query = readQuery(request, ErpProductMappingListQuery);
    return jsonResponse(await listProductMappings(client.id, query), {
      requestId,
    });
  });
}
