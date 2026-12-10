import {
  createReservation,
  listReservations,
} from "@/modules/reservations/reservations";
import {
  ReservationCreate,
  ReservationListQuery,
} from "@/modules/reservations/schemas";
import { authorizeStore, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readQuery,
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
    await authorizeStore(user, id);
    const query = readQuery(request, ReservationListQuery);
    return jsonResponse(await listReservations(id, query), { requestId });
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ storeId: string }> },
) {
  const { storeId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireUser(request);
    const id = readUuidParam(storeId, "storeId");
    await authorizeStore(user, id, { write: true });
    const body = await readJsonBody(request, ReservationCreate);
    const { reservation, created } = await createReservation(
      { userId: user.id, requestId },
      id,
      body,
    );
    return jsonResponse(reservation, {
      status: created ? 201 : 200,
      requestId,
    });
  });
}
