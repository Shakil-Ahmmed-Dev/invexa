import { getVariant, updateVariant } from "@/modules/catalog/products";
import { VariantUpdate } from "@/modules/catalog/schemas";
import { requireCatalogAdmin, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ variantId: string }> },
) {
  const { variantId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    return jsonResponse(
      await getVariant(readUuidParam(variantId, "variantId")),
      { requestId },
    );
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ variantId: string }> },
) {
  const { variantId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireCatalogAdmin(request);
    const input = await readJsonBody(request, VariantUpdate);
    return jsonResponse(
      await updateVariant(readUuidParam(variantId, "variantId"), input),
      { requestId },
    );
  });
}
