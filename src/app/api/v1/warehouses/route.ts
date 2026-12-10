import { WarehouseCreate, WarehouseListQuery } from "@/modules/stores/schemas";
import { createWarehouse, listWarehouses } from "@/modules/stores/warehouses";
import { requireGlobalAdmin } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readQuery,
} from "@/server/http";

/** All warehouses. Store users see theirs via /stores/{storeId}/warehouses. */
export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "list all warehouses");
    const query = readQuery(request, WarehouseListQuery);
    return jsonResponse(await listWarehouses(query), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "create warehouses");
    const input = await readJsonBody(request, WarehouseCreate);
    return jsonResponse(
      await createWarehouse({ userId: user.id, requestId }, input),
      { status: 201, requestId },
    );
  });
}
