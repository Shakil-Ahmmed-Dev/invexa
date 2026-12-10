import { createVariant, listVariants } from "@/modules/catalog/products";
import { VariantCreate, VariantListQuery } from "@/modules/catalog/schemas";
import { requireCatalogAdmin, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readQuery,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ productId: string }> },
) {
  const { productId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    const query = readQuery(request, VariantListQuery);
    return jsonResponse(
      await listVariants(readUuidParam(productId, "productId"), query),
      { requestId },
    );
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ productId: string }> },
) {
  const { productId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireCatalogAdmin(request);
    const input = await readJsonBody(request, VariantCreate);
    return jsonResponse(
      await createVariant(readUuidParam(productId, "productId"), input),
      { status: 201, requestId },
    );
  });
}
