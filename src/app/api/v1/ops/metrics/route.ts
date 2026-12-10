import { collectOpsMetrics } from "@/modules/ops/metrics";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse } from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "view operational metrics");
    const metrics = await collectOpsMetrics();
    return jsonResponse(metrics, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  });
}
