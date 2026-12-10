import { listStockBalances } from "@/modules/inventory/balances";
import { StockBalanceListQuery } from "@/modules/inventory/schemas";
import { requireUser } from "@/server/authz";
import { handleApi, jsonResponse, readQuery } from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    const query = readQuery(request, StockBalanceListQuery);
    return jsonResponse(await listStockBalances(query), { requestId });
  });
}
