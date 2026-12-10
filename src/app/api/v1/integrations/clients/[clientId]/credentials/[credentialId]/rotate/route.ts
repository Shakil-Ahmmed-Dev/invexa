import { rotateIntegrationCredential } from "@/modules/integrations/credentials";
import { IntegrationCredentialRotate } from "@/modules/integrations/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readOptionalJsonBody,
  readUuidParam,
} from "@/server/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string; credentialId: string }> },
) {
  const { clientId, credentialId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(
      request,
      "rotate integration credentials",
    );
    const cId = readUuidParam(clientId, "clientId");
    const credId = readUuidParam(credentialId, "credentialId");
    const body = await readOptionalJsonBody(request, IntegrationCredentialRotate);
    const rotated = await rotateIntegrationCredential(
      { userId: user.id, requestId },
      cId,
      credId,
      body,
    );
    return jsonResponse(rotated, { status: 201, requestId });
  });
}
