import { getProduct, updateProduct } from "@/modules/catalog/products";
import { ProductUpdate } from "@/modules/catalog/schemas";
import { requireCatalogAdmin, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ productId: string }> },
) {
  const { productId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    return jsonResponse(
      await getProduct(readUuidParam(productId, "productId")),
      { requestId },
    );
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ productId: string }> },
) {
  const { productId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireCatalogAdmin(request);
    const input = await readJsonBody(request, ProductUpdate);
    return jsonResponse(
      await updateProduct(readUuidParam(productId, "productId"), input),
      { requestId },
    );
  });
}
