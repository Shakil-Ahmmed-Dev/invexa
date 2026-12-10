import { eq } from "drizzle-orm";
import { userStoreAccess } from "@/db/schema";
import { listReturns, recordReturn } from "@/modules/returns/returns";
import { ReturnCreate, ReturnListQuery } from "@/modules/returns/schemas";
import { authorizeStore, isGlobalAdmin, requireUser } from "@/server/authz";
import { getDb } from "@/server/db";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readQuery,
} from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const query = readQuery(request, ReturnListQuery);

    let allowedStoreIds: string[] | null = null;
    if (query.storeId) {
      await authorizeStore(user, query.storeId);
    } else if (!isGlobalAdmin(user)) {
      const accessRows = await getDb()
        .select({ storeId: userStoreAccess.storeId })
        .from(userStoreAccess)
        .where(eq(userStoreAccess.userId, user.id));
      allowedStoreIds = accessRows.map((row) => row.storeId);
    }

    return jsonResponse(await listReturns(query, allowedStoreIds), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const body = await readJsonBody(request, ReturnCreate);
    await authorizeStore(user, body.storeId, { write: true });
    const created = await recordReturn(
      { userId: user.id, requestId },
      body.storeId,
      body,
    );
    return jsonResponse(created, { status: 201, requestId });
  });
}
