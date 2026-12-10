import {
  WarehouseTransferCreate,
  WarehouseTransferListQuery,
} from "@/modules/inventory/schemas";
import {
  createWarehouseTransfer,
  listWarehouseTransfers,
} from "@/modules/inventory/transfers";
import { requireGlobalAdmin, requireUser } from "@/server/authz";
import { handleApi, jsonResponse, readJsonBody, readQuery } from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    const query = readQuery(request, WarehouseTransferListQuery);
    return jsonResponse(await listWarehouseTransfers(query), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "transfer stock between warehouses");
    const input = await readJsonBody(request, WarehouseTransferCreate);
    return jsonResponse(
      await createWarehouseTransfer({ userId: user.id, requestId }, input),
      { status: 201, requestId },
    );
  });
}
