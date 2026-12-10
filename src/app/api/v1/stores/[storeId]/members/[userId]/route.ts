import { removeStoreMember, upsertStoreMember } from "@/modules/stores/members";
import { StoreMemberUpsert } from "@/modules/stores/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import {
  emptyResponse,
  handleApi,
  jsonResponse,
  readJsonBody,
  readUserIdParam,
  readUuidParam,
} from "@/server/http";

type Params = { params: Promise<{ storeId: string; userId: string }> };

/** Grant or change a user's store-scoped role. */
export async function PUT(request: Request, { params }: Params) {
  const { storeId, userId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "manage store members");
    const input = await readJsonBody(request, StoreMemberUpsert);
    return jsonResponse(
      await upsertStoreMember(
        { userId: user.id, requestId },
        readUuidParam(storeId, "storeId"),
        readUserIdParam(userId),
        input.role,
      ),
      { requestId },
    );
  });
}

/** Remove a user's store-scoped access. */
export async function DELETE(request: Request, { params }: Params) {
  const { storeId, userId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "manage store members");
    await removeStoreMember(
      { userId: user.id, requestId },
      readUuidParam(storeId, "storeId"),
      readUserIdParam(userId),
    );
    return emptyResponse(requestId);
  });
}
