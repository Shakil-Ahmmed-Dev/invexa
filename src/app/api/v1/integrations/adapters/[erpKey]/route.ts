import { requireErpAdapter } from "@/modules/erp/adapters/registry";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse } from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ erpKey: string }> },
) {
  const { erpKey } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "view ERP adapter contracts");
    const adapter = requireErpAdapter(erpKey);
    return jsonResponse(adapter.descriptor, { requestId });
  });
}
