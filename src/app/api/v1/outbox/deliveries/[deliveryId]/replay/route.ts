import { replayOutboxDelivery } from "@/modules/outbox/delivery";
import { requireGlobalAdmin } from "@/server/authz";
import { handleApi, jsonResponse, readUuidParam } from "@/server/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ deliveryId: string }> },
) {
  const { deliveryId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "replay outbox delivery");
    const id = readUuidParam(deliveryId, "deliveryId");
    const created = await replayOutboxDelivery(
      { userId: user.id, requestId },
      id,
    );
    return jsonResponse(created, { status: 201, requestId });
  });
}
