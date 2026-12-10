import { getReturn } from "@/modules/returns/returns";
import { authorizeStore, requireUser } from "@/server/authz";
import { handleApi, jsonResponse, readUuidParam } from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ returnId: string }> },
) {
  const { returnId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const id = readUuidParam(returnId, "returnId");
    const ret = await getReturn(id);
    await authorizeStore(user, ret.storeId);
    return jsonResponse(ret, { requestId });
  });
}
