import { createBrand, listBrands } from "@/modules/catalog/brands";
import { BrandCreate, BrandListQuery } from "@/modules/catalog/schemas";
import { requireCatalogAdmin, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readQuery,
} from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    const query = readQuery(request, BrandListQuery);
    return jsonResponse(await listBrands(query), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireCatalogAdmin(request);
    const input = await readJsonBody(request, BrandCreate);
    return jsonResponse(await createBrand(input), { status: 201, requestId });
  });
}
