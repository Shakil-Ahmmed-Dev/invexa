import { TrackingModeUpdate } from "@/modules/inventory/schemas";
import { setTrackingMode } from "@/modules/inventory/stock";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse, readJsonBody, readUuidParam } from "@/server/http";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ variantId: string }> },
) {
  const { variantId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "change inventory tracking mode");
    const id = readUuidParam(variantId, "variantId");
    const input = await readJsonBody(request, TrackingModeUpdate);
    return jsonResponse(await setTrackingMode({ userId: user.id, requestId }, id, input), {
      requestId,
    });
  });
}
