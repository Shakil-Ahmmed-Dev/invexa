import { getReservation } from "@/modules/reservations/reservations";
import { handleApi, jsonResponse, readUuidParam } from "@/server/http";
import { requireIntegration } from "@/server/integration-auth";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ reservationId: string }> },
) {
  const { reservationId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const { store } = await requireIntegration(request, {
      requestId,
      scope: "reservations:read",
      rateLimitBucket: "integration_general",
    });
    const rId = readUuidParam(reservationId, "reservationId");
    return jsonResponse(await getReservation(store.id, rId), { requestId });
  });
}
