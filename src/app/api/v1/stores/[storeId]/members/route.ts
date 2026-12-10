import { listStoreMembers } from "@/modules/stores/members";
import { authorizeStore, requireUser } from "@/server/authz";
import { AppError, ProblemCode } from "@/server/errors";
import { handleApi, jsonResponse, readUuidParam } from "@/server/http";

/** Store-scoped members. Visible to global admins and the store's managers. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ storeId: string }> },
) {
  const { storeId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const id = readUuidParam(storeId, "storeId");
    const { role } = await authorizeStore(user, id);
    if (role === "VIEWER") {
      throw new AppError(
        403,
        ProblemCode.FORBIDDEN,
        "Forbidden",
        "STORE_MANAGER or higher is required to view store members.",
      );
    }
    return jsonResponse(await listStoreMembers(id), { requestId });
  });
}
