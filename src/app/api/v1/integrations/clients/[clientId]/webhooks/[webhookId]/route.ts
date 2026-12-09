import { WebhookEndpointUpdate } from "@/modules/outbox/schemas";
import {
  deactivateWebhookEndpoint,
  getWebhookEndpoint,
  updateWebhookEndpoint,
} from "@/modules/outbox/webhooks";
import { requireGlobalAdmin } from "@/server/authz";
import {
  emptyResponse,
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ clientId: string; webhookId: string }> },
) {
  const { clientId, webhookId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "view webhook endpoint");
    const cId = readUuidParam(clientId, "clientId");
    const wId = readUuidParam(webhookId, "webhookId");
    return jsonResponse(await getWebhookEndpoint(cId, wId), { requestId });
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ clientId: string; webhookId: string }> },
) {
  const { clientId, webhookId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "update webhook endpoint");
    const cId = readUuidParam(clientId, "clientId");
    const wId = readUuidParam(webhookId, "webhookId");
    const body = await readJsonBody(request, WebhookEndpointUpdate);
    return jsonResponse(
      await updateWebhookEndpoint({ userId: user.id, requestId }, cId, wId, body),
      { requestId },
    );
  });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ clientId: string; webhookId: string }> },
) {
  const { clientId, webhookId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "deactivate webhook endpoint");
    const cId = readUuidParam(clientId, "clientId");
    const wId = readUuidParam(webhookId, "webhookId");
    await deactivateWebhookEndpoint({ userId: user.id, requestId }, cId, wId);
    return emptyResponse(requestId);
  });
}
