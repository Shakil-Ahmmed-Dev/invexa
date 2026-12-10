import { listIntegrationEvents } from "@/modules/outbox/events";
import { OutboxEventFeedQuery } from "@/modules/outbox/schemas";
import { handleApi, jsonResponse, readQuery } from "@/server/http";
import { requireIntegration } from "@/server/integration-auth";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const { store } = await requireIntegration(request, {
      requestId,
      scope: "events:read",
      rateLimitBucket: "integration_general",
    });
    const query = readQuery(request, OutboxEventFeedQuery);
    return jsonResponse(await listIntegrationEvents(store.id, query), {
      requestId,
    });
  });
}
