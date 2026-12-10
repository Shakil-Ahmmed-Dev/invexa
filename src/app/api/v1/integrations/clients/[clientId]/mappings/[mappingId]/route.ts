import {
  archiveProductMapping,
  getProductMapping,
  updateProductMapping,
} from "@/modules/erp/mappings";
import { ErpProductMappingUpdate } from "@/modules/erp/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import {
  emptyResponse,
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ clientId: string; mappingId: string }> },
) {
  const { clientId, mappingId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "view ERP product mappings");
    const id = readUuidParam(clientId, "clientId");
    const mapId = readUuidParam(mappingId, "mappingId");
    return jsonResponse(await getProductMapping(id, mapId), { requestId });
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ clientId: string; mappingId: string }> },
) {
  const { clientId, mappingId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "update ERP product mappings");
    const id = readUuidParam(clientId, "clientId");
    const mapId = readUuidParam(mappingId, "mappingId");
    const body = await readJsonBody(request, ErpProductMappingUpdate);
    return jsonResponse(
      await updateProductMapping({ userId: user.id, requestId }, id, mapId, body),
      { requestId },
    );
  });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ clientId: string; mappingId: string }> },
) {
  const { clientId, mappingId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "archive ERP product mappings");
    const id = readUuidParam(clientId, "clientId");
    const mapId = readUuidParam(mappingId, "mappingId");
    await archiveProductMapping({ userId: user.id, requestId }, id, mapId);
    return emptyResponse(requestId);
  });
}
