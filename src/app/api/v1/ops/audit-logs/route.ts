import { listAuditLogs } from "@/modules/ops/audit";
import { AuditLogListQuery } from "@/modules/ops/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse, readQuery } from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "list audit logs");
    const query = readQuery(request, AuditLogListQuery);
    const page = await listAuditLogs(query);
    return jsonResponse(page, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  });
}
