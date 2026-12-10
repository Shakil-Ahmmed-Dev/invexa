import { fulfillReservation } from "@/modules/reservations/reservations";
import { ReservationFulfill } from "@/modules/reservations/schemas";
import { authorizeStore, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ storeId: string; reservationId: string }> },
) {
  const { storeId, reservationId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const sId = readUuidParam(storeId, "storeId");
    const rId = readUuidParam(reservationId, "reservationId");
    await authorizeStore(user, sId, { write: true });
    const body = await readJsonBody(request, ReservationFulfill);
    const { result, created } = await fulfillReservation(
      { userId: user.id, requestId },
      sId,
      rId,
      body,
    );
    return jsonResponse(result, {
      status: created ? 201 : 200,
      requestId,
    });
  });
}
