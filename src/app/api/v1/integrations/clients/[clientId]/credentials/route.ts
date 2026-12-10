import {
  createIntegrationCredential,
  listIntegrationCredentials,
} from "@/modules/integrations/credentials";
import {
  IntegrationCredentialCreate,
  IntegrationCredentialListQuery,
} from "@/modules/integrations/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readQuery,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "list integration credentials");
    const id = readUuidParam(clientId, "clientId");
    const query = readQuery(request, IntegrationCredentialListQuery);
    return jsonResponse(await listIntegrationCredentials(id, query), {
      requestId,
    });
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(
      request,
      "issue integration credentials",
    );
    const id = readUuidParam(clientId, "clientId");
    const body = await readJsonBody(request, IntegrationCredentialCreate);
    const created = await createIntegrationCredential(
      { userId: user.id, requestId },
      id,
      body,
    );
    return jsonResponse(created, { status: 201, requestId });
  });
}
