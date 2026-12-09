import { listAdminOutboxEvents } from "@/modules/outbox/events";
import { AdminOutboxEventFeedQuery } from "@/modules/outbox/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse, readQuery } from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "list outbox events");
    const query = readQuery(request, AdminOutboxEventFeedQuery);
    return jsonResponse(await listAdminOutboxEvents(query), { requestId });
  });
}
