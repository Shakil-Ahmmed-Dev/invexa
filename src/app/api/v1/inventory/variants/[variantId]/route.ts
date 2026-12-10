import { getVariantStock } from "@/modules/inventory/stock";
import { requireUser } from "@/server/authz";
import { handleApi, jsonResponse, readUuidParam } from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ variantId: string }> },
) {
  const { variantId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    return jsonResponse(await getVariantStock(readUuidParam(variantId, "variantId")), {
      requestId,
    });
  });
}
