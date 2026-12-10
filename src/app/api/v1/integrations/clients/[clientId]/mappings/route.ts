import {
  bulkUpsertProductMappings,
  createProductMapping,
  listProductMappings,
} from "@/modules/erp/mappings";
import {
  ErpProductMappingBulkUpsert,
  ErpProductMappingCreate,
  ErpProductMappingListQuery,
} from "@/modules/erp/schemas";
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
    await requireGlobalAdmin(request, "list ERP product mappings");
    const id = readUuidParam(clientId, "clientId");
    const query = readQuery(request, ErpProductMappingListQuery);
    return jsonResponse(await listProductMappings(id, query), { requestId });
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "create ERP product mappings");
    const id = readUuidParam(clientId, "clientId");
    const body = await readJsonBody(request, ErpProductMappingCreate);
    return jsonResponse(
      await createProductMapping({ userId: user.id, requestId }, id, body),
      { status: 201, requestId },
    );
  });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "bulk upsert ERP product mappings");
    const id = readUuidParam(clientId, "clientId");
    const body = await readJsonBody(request, ErpProductMappingBulkUpsert);
    return jsonResponse(
      await bulkUpsertProductMappings({ userId: user.id, requestId }, id, body),
      { requestId },
    );
  });
}
