import { cancelReservation } from "@/modules/reservations/reservations";
import { ReservationCancel } from "@/modules/reservations/schemas";
import { authorizeStore, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readOptionalJsonBody,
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
    const body = await readOptionalJsonBody(request, ReservationCancel);
    return jsonResponse(
      await cancelReservation({ userId: user.id, requestId }, sId, rId, body),
      { requestId },
    );
  });
}
