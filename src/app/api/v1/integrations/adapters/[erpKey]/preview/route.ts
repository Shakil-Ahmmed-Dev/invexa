import { previewErpPayload } from "@/modules/erp/adapters/registry";
import { ErpPreviewRequest } from "@/modules/erp/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse, readJsonBody } from "@/server/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ erpKey: string }> },
) {
  const { erpKey } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "preview ERP payload normalization");
    const body = await readJsonBody(request, ErpPreviewRequest);
    return jsonResponse(previewErpPayload(erpKey, body), { requestId });
  });
}
