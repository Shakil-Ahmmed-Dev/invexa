import { StoreSettingsUpdate } from "@/modules/stores/schemas";
import { getStore, updateStoreSettings } from "@/modules/stores/stores";
import { authorizeStore, requireGlobalAdmin, requireUser } from "@/server/authz";
import { AppError, ProblemCode } from "@/server/errors";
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
    const { settings } = await getStore(id, role);
    if (!settings) {
      throw new AppError(
        409,
        ProblemCode.STORE_SETTINGS_MISSING,
        "Store settings missing",
        "The store has no settings row yet. PATCH this resource to create it.",
      );
    }
    return jsonResponse(settings, { requestId });
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ storeId: string }> },
) {
  const { storeId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "change store settings");
    const id = readUuidParam(storeId, "storeId");
    const input = await readJsonBody(request, StoreSettingsUpdate);
    return jsonResponse(
      await updateStoreSettings({ userId: user.id, requestId }, id, input),
      { requestId },
    );
  });
}
