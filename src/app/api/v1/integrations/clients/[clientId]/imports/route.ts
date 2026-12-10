import { createImportBatch, listImportBatches } from "@/modules/imports/imports";
import { ImportBatchCreate, ImportBatchListQuery } from "@/modules/imports/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readQuery,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "list import batches");
    const id = readUuidParam(clientId, "clientId");
    const query = readQuery(request, ImportBatchListQuery);
    return jsonResponse(await listImportBatches(id, query), { requestId });
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "create import batch");
    const id = readUuidParam(clientId, "clientId");
    const body = await readJsonBody(request, ImportBatchCreate);
    return jsonResponse(
      await createImportBatch({ userId: user.id, requestId }, id, body),
      { status: 201, requestId },
    );
  });
}
