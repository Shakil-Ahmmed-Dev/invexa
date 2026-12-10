import { cancelReservation } from "@/modules/reservations/reservations";
import { ReservationCancel } from "@/modules/reservations/schemas";
import {
  handleApi,
  parseOptionalJsonString,
  readUuidParam,
} from "@/server/http";
import { withIdempotency } from "@/server/idempotency";
import { requireIntegration } from "@/server/integration-auth";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ reservationId: string }> },
) {
  const { reservationId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const { credential, store, actor } = await requireIntegration(request, {
      requestId,
      scope: "reservations:write",
      write: true,
      rateLimitBucket: "integration_stock",
    });
    const rId = readUuidParam(reservationId, "reservationId");
    return withIdempotency(
      request,
      { credentialId: credential.id, requestId },
      async (rawBody) => {
        const body = parseOptionalJsonString(rawBody, ReservationCancel);
        const reservation = await cancelReservation(
          actor,
          store.id,
          rId,
          body,
        );
        return {
          status: 200,
          body: reservation as unknown as Record<string, unknown>,
        };
      },
    );
  });
}
