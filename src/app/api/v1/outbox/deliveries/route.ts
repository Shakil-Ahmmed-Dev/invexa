import { listOutboxDeliveries } from "@/modules/outbox/delivery";
import { OutboxDeliveryListQuery } from "@/modules/outbox/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse, readQuery } from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "list outbox deliveries");
    const query = readQuery(request, OutboxDeliveryListQuery);
    return jsonResponse(await listOutboxDeliveries(query), { requestId });
  });
}
