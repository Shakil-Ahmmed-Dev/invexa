import {
  createReservation,
  listReservations,
} from "@/modules/reservations/reservations";
import {
  ReservationCreate,
  ReservationListQuery,
} from "@/modules/reservations/schemas";
import {
  handleApi,
  jsonResponse,
  parseJsonString,
  readQuery,
} from "@/server/http";
import { withIdempotency } from "@/server/idempotency";
import { requireIntegration } from "@/server/integration-auth";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const { store } = await requireIntegration(request, {
      requestId,
      scope: "reservations:read",
      rateLimitBucket: "integration_general",
    });
    const query = readQuery(request, ReservationListQuery);
    return jsonResponse(await listReservations(store.id, query), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const { credential, store, actor } = await requireIntegration(request, {
      requestId,
      scope: "reservations:write",
      write: true,
      rateLimitBucket: "integration_stock",
    });
    return withIdempotency(
      request,
      { credentialId: credential.id, requestId },
      async (rawBody) => {
        const body = parseJsonString(rawBody, ReservationCreate);
        const { reservation, created } = await createReservation(
          actor,
          store.id,
          body,
        );
        return {
          status: created ? 201 : 200,
          body: reservation as unknown as Record<string, unknown>,
        };
      },
    );
  });
}
