import { createProduct, listProducts } from "@/modules/catalog/products";
import { ProductCreate, ProductListQuery } from "@/modules/catalog/schemas";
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
    const query = readQuery(request, ProductListQuery);
    return jsonResponse(await listProducts(query), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireCatalogAdmin(request);
    const input = await readJsonBody(request, ProductCreate);
    return jsonResponse(await createProduct(input), {
      status: 201,
      requestId,
    });
  });
}
