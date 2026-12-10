import { WarehouseUpdate } from "@/modules/stores/schemas";
import { getWarehouse, updateWarehouse } from "@/modules/stores/warehouses";
import { requireGlobalAdmin } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

type Params = { params: Promise<{ warehouseId: string }> };

export async function GET(request: Request, { params }: Params) {
  const { warehouseId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "view warehouses");
    return jsonResponse(
      await getWarehouse(readUuidParam(warehouseId, "warehouseId")),
      { requestId },
    );
  });
}

export async function PATCH(request: Request, { params }: Params) {
  const { warehouseId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "manage warehouses");
    const input = await readJsonBody(request, WarehouseUpdate);
    return jsonResponse(
      await updateWarehouse(
        { userId: user.id, requestId },
        readUuidParam(warehouseId, "warehouseId"),
        input,
      ),
      { requestId },
    );
  });
}
