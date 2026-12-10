import { getImportBatchReconciliation } from "@/modules/imports/imports";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse, readUuidParam } from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ clientId: string; batchId: string }> },
) {
  const { clientId, batchId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "view import batch reconciliation");
    const id = readUuidParam(clientId, "clientId");
    const bId = readUuidParam(batchId, "batchId");
    return jsonResponse(await getImportBatchReconciliation(id, bId), { requestId });
  });
}
