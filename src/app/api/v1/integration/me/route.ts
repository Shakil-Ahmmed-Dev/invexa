import { handleApi, jsonResponse } from "@/server/http";
import { requireIntegration } from "@/server/integration-auth";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const { client, credential, store } = await requireIntegration(request, {
      requestId,
      rateLimitBucket: "integration_general",
    });
    return jsonResponse({ client, credential, store }, { requestId });
  });
}
