import { getBrand, updateBrand } from "@/modules/catalog/brands";
import { BrandUpdate } from "@/modules/catalog/schemas";
import { requireCatalogAdmin, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ brandId: string }> },
) {
  const { brandId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    return jsonResponse(await getBrand(readUuidParam(brandId, "brandId")), {
      requestId,
    });
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ brandId: string }> },
) {
  const { brandId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireCatalogAdmin(request);
    const input = await readJsonBody(request, BrandUpdate);
    return jsonResponse(
      await updateBrand(readUuidParam(brandId, "brandId"), input),
      { requestId },
    );
  });
}
