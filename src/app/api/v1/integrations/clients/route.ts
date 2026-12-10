import {
  createIntegrationClient,
  listIntegrationClients,
} from "@/modules/integrations/clients";
import {
  IntegrationClientCreate,
  IntegrationClientListQuery,
} from "@/modules/integrations/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readQuery,
} from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "list integration clients");
    const query = readQuery(request, IntegrationClientListQuery);
    return jsonResponse(await listIntegrationClients(query), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "create integration clients");
    const body = await readJsonBody(request, IntegrationClientCreate);
    const created = await createIntegrationClient(
      { userId: user.id, requestId },
      body,
    );
    return jsonResponse(created, { status: 201, requestId });
  });
}
