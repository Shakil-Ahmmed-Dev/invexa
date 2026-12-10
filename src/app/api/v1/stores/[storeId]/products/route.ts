import { listStoreProducts } from "@/modules/catalog/store-products";
import { StoreProductListQuery } from "@/modules/catalog/schemas";
import { authorizeStore, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readQuery,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ storeId: string }> },
) {
  const { storeId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const id = readUuidParam(storeId, "storeId");
    await authorizeStore(user, id);
    const query = readQuery(request, StoreProductListQuery);
    return jsonResponse(await listStoreProducts(id, query), { requestId });
  });
}
