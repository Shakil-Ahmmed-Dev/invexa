import { WebhookEndpointCreate } from "@/modules/outbox/schemas";
import {
  createWebhookEndpoint,
  listWebhookEndpoints,
} from "@/modules/outbox/webhooks";
import { requireGlobalAdmin } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "list webhook endpoints");
    const id = readUuidParam(clientId, "clientId");
    return jsonResponse(await listWebhookEndpoints(id), { requestId });
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "create webhook endpoints");
    const id = readUuidParam(clientId, "clientId");
    const body = await readJsonBody(request, WebhookEndpointCreate);
    const created = await createWebhookEndpoint(
      { userId: user.id, requestId },
      id,
      body,
    );
    return jsonResponse(created, { status: 201, requestId });
  });
}
