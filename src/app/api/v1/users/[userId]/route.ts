import { UserUpdate } from "@/modules/users/schemas";
import { getUserById, updateUser } from "@/modules/users/users";
import { requireGlobalAdmin } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readUserIdParam,
} from "@/server/http";

type Params = { params: Promise<{ userId: string }> };

export async function GET(request: Request, { params }: Params) {
  const { userId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "view user details");
    return jsonResponse(await getUserById(readUserIdParam(userId)), {
      requestId,
    });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  const { userId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const actor = await requireGlobalAdmin(request, "update users");
    const input = await readJsonBody(request, UserUpdate);
    return jsonResponse(
      await updateUser(
        { userId: actor.id, requestId },
        readUserIdParam(userId),
        input,
      ),
      { requestId },
    );
  });
}
