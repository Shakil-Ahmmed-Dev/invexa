import {
  getEffectiveProduct,
  upsertStoreProduct,
} from "@/modules/catalog/store-products";
import { StoreProductUpdate } from "@/modules/catalog/schemas";
import { authorizeStore, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ storeId: string; variantId: string }> },
) {
  const { storeId, variantId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const id = readUuidParam(storeId, "storeId");
    await authorizeStore(user, id);
    return jsonResponse(
      await getEffectiveProduct(id, readUuidParam(variantId, "variantId")),
      { requestId },
    );
  });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ storeId: string; variantId: string }> },
) {
  const { storeId, variantId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const id = readUuidParam(storeId, "storeId");
    await authorizeStore(user, id, { write: true });
    const input = await readJsonBody(request, StoreProductUpdate);
    return jsonResponse(
      await upsertStoreProduct(
        id,
        readUuidParam(variantId, "variantId"),
        input,
      ),
      { requestId },
    );
  });
}
