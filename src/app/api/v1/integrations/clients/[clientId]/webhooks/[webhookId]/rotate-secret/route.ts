import { rotateWebhookSecret } from "@/modules/outbox/webhooks";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse, readUuidParam } from "@/server/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string; webhookId: string }> },
) {
  const { clientId, webhookId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "rotate webhook secret");
    const cId = readUuidParam(clientId, "clientId");
    const wId = readUuidParam(webhookId, "webhookId");
    return jsonResponse(
      await rotateWebhookSecret({ userId: user.id, requestId }, cId, wId),
      { requestId },
    );
  });
}
