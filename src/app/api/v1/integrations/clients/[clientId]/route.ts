import {
  getIntegrationClient,
  updateIntegrationClient,
} from "@/modules/integrations/clients";
import { IntegrationClientUpdate } from "@/modules/integrations/schemas";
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
    await requireGlobalAdmin(request, "view integration clients");
    const id = readUuidParam(clientId, "clientId");
    return jsonResponse(await getIntegrationClient(id), { requestId });
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "update integration clients");
    const id = readUuidParam(clientId, "clientId");
    const body = await readJsonBody(request, IntegrationClientUpdate);
    return jsonResponse(
      await updateIntegrationClient({ userId: user.id, requestId }, id, body),
      { requestId },
    );
  });
}
