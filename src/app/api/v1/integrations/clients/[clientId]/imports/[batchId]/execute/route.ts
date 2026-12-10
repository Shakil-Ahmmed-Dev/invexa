import { executeImportBatch } from "@/modules/imports/imports";
import { ImportBatchExecute } from "@/modules/imports/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readOptionalJsonBody,
  readUuidParam,
} from "@/server/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string; batchId: string }> },
) {
  const { clientId, batchId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "execute import batch");
    const id = readUuidParam(clientId, "clientId");
    const bId = readUuidParam(batchId, "batchId");
    const body = await readOptionalJsonBody(request, ImportBatchExecute);
    return jsonResponse(
      await executeImportBatch({ userId: user.id, requestId }, id, bId, body),
      { status: 201, requestId },
    );
  });
}
