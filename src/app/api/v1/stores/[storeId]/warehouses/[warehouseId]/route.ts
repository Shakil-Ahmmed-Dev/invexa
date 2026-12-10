import { StoreWarehouseGrant } from "@/modules/stores/schemas";
import {
  grantStoreWarehouse,
  revokeStoreWarehouse,
} from "@/modules/stores/warehouses";
import { requireGlobalAdmin } from "@/server/authz";
import {
  emptyResponse,
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

type Params = { params: Promise<{ storeId: string; warehouseId: string }> };

/** Grant or update a store's access to a warehouse (priority, default). */
export async function PUT(request: Request, { params }: Params) {
  const { storeId, warehouseId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "manage store warehouse access");
    const input = await readJsonBody(request, StoreWarehouseGrant);
    return jsonResponse(
      await grantStoreWarehouse(
        { userId: user.id, requestId },
        readUuidParam(storeId, "storeId"),
        readUuidParam(warehouseId, "warehouseId"),
        input,
      ),
      { requestId },
    );
  });
}

/** Revoke a store's access to a warehouse (soft revoke; history is kept). */
export async function DELETE(request: Request, { params }: Params) {
  const { storeId, warehouseId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "manage store warehouse access");
    await revokeStoreWarehouse(
      { userId: user.id, requestId },
      readUuidParam(storeId, "storeId"),
      readUuidParam(warehouseId, "warehouseId"),
    );
    return emptyResponse(requestId);
  });
}
