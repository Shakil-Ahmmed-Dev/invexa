import {
  getCategory,
  updateCategory,
} from "@/modules/catalog/categories";
import { CategoryUpdate } from "@/modules/catalog/schemas";
import { requireCatalogAdmin, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ categoryId: string }> },
) {
  const { categoryId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    return jsonResponse(await getCategory(readUuidParam(categoryId, "categoryId")), {
      requestId,
    });
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ categoryId: string }> },
) {
  const { categoryId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireCatalogAdmin(request);
    const input = await readJsonBody(request, CategoryUpdate);
    return jsonResponse(
      await updateCategory(readUuidParam(categoryId, "categoryId"), input),
      { requestId },
    );
  });
}
