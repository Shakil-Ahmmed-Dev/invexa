import { getWarehouseTransfer } from "@/modules/inventory/transfers";
import { requireUser } from "@/server/authz";
import { handleApi, jsonResponse, readUuidParam } from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ transferId: string }> },
) {
  const { transferId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    return jsonResponse(
      await getWarehouseTransfer(readUuidParam(transferId, "transferId")),
      { requestId },
    );
  });
}
