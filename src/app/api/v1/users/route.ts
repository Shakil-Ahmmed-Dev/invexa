import { UserCreate, UserListQuery } from "@/modules/users/schemas";
import { createUser, listUsers } from "@/modules/users/users";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse, readJsonBody, readQuery } from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireGlobalAdmin(request, "list users");
    const query = readQuery(request, UserListQuery);
    return jsonResponse(await listUsers(query), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const actor = await requireGlobalAdmin(request, "create users");
    const input = await readJsonBody(request, UserCreate);
    return jsonResponse(
      await createUser({ userId: actor.id, requestId }, input),
      { status: 201, requestId },
    );
  });
}
