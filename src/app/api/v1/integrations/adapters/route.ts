import { listErpAdapters } from "@/modules/erp/adapters/registry";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse } from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "list ERP adapters");
    return jsonResponse({ data: listErpAdapters() }, { requestId });
  });
}
