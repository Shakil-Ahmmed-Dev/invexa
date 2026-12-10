import { searchVariants } from "@/modules/catalog/products";
import { VariantSearchQuery } from "@/modules/catalog/schemas";
import { requireUser } from "@/server/authz";
import { handleApi, jsonResponse, readQuery } from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    const query = readQuery(request, VariantSearchQuery);
    return jsonResponse(await searchVariants(query), { requestId });
  });
}
