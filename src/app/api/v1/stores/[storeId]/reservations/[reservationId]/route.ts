import { getReservation } from "@/modules/reservations/reservations";
import { authorizeStore, requireUser } from "@/server/authz";
import { handleApi, jsonResponse, readUuidParam } from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ storeId: string; reservationId: string }> },
) {
  const { storeId, reservationId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const sId = readUuidParam(storeId, "storeId");
    const rId = readUuidParam(reservationId, "reservationId");
    await authorizeStore(user, sId);
    return jsonResponse(await getReservation(sId, rId), { requestId });
  });
}
