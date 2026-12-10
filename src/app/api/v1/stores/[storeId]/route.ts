import { StoreUpdate } from "@/modules/stores/schemas";
import { getStore, updateStore } from "@/modules/stores/stores";
import { authorizeStore, requireGlobalAdmin, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ storeId: string }> },
) {
  const { storeId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const id = readUuidParam(storeId, "storeId");
    const { role } = await authorizeStore(user, id);
    return jsonResponse(await getStore(id, role), { requestId });
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ storeId: string }> },
) {
  const { storeId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "manage stores");
    const id = readUuidParam(storeId, "storeId");
    const input = await readJsonBody(request, StoreUpdate);
    return jsonResponse(
      await updateStore({ userId: user.id, requestId, role: user.role }, id, input),
      { requestId },
    );
  });
}
