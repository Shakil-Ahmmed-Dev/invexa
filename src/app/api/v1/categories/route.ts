import { createCategory, listCategories } from "@/modules/catalog/categories";
import {
  CategoryCreate,
  CategoryListQuery,
} from "@/modules/catalog/schemas";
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
    const query = readQuery(request, CategoryListQuery);
    return jsonResponse(await listCategories(query), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireCatalogAdmin(request);
    const input = await readJsonBody(request, CategoryCreate);
    return jsonResponse(await createCategory(input), {
      status: 201,
      requestId,
    });
  });
}
