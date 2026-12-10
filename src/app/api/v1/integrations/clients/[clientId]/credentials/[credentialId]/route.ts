import { revokeIntegrationCredential } from "@/modules/integrations/credentials";
import { requireGlobalAdmin } from "@/server/authz";
import { emptyResponse, handleApi, readUuidParam } from "@/server/http";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ clientId: string; credentialId: string }> },
) {
  const { clientId, credentialId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(
      request,
      "revoke integration credentials",
    );
    const cId = readUuidParam(clientId, "clientId");
    const credId = readUuidParam(credentialId, "credentialId");
    await revokeIntegrationCredential(
      { userId: user.id, requestId },
      cId,
      credId,
    );
    return emptyResponse(requestId);
  });
}
