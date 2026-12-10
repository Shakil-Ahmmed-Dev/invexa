import { StoreCreate, StoreListQuery } from "@/modules/stores/schemas";
import { createStore, listStores } from "@/modules/stores/stores";
import { requireGlobalAdmin, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readQuery,
} from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const query = readQuery(request, StoreListQuery);
    return jsonResponse(await listStores(user, query), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "create stores");
    const input = await readJsonBody(request, StoreCreate);
    return jsonResponse(
      await createStore({ userId: user.id, requestId, role: user.role }, input),
      { status: 201, requestId },
    );
  });
}
