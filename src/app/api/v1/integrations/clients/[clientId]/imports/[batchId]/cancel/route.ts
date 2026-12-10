import { cancelImportBatch } from "@/modules/imports/imports";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse, readUuidParam } from "@/server/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string; batchId: string }> },
) {
  const { clientId, batchId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "cancel import batch");
    const id = readUuidParam(clientId, "clientId");
    const bId = readUuidParam(batchId, "batchId");
    return jsonResponse(
      await cancelImportBatch({ userId: user.id, requestId }, id, bId),
      { requestId },
    );
  });
}
