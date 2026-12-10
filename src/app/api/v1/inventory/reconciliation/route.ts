import { reconcileInventory } from "@/modules/inventory/reconciliation";
import { ReconciliationQuery } from "@/modules/inventory/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse, readQuery } from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "run inventory reconciliation");
    const query = readQuery(request, ReconciliationQuery);
    return jsonResponse(await reconcileInventory(query), { requestId });
  });
}
