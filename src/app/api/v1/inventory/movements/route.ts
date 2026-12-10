import { StockAdjustmentCreate, StockMovementListQuery } from "@/modules/inventory/schemas";
import { listStockMovements, postStockAdjustment } from "@/modules/inventory/stock";
import { requireGlobalAdmin, requireUser } from "@/server/authz";
import { handleApi, jsonResponse, readJsonBody, readQuery } from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    const query = readQuery(request, StockMovementListQuery);
    return jsonResponse(await listStockMovements(query), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "post stock movements");
    const input = await readJsonBody(request, StockAdjustmentCreate);
    return jsonResponse(await postStockAdjustment({ userId: user.id, requestId }, input), {
      status: 201,
      requestId,
    });
  });
}
