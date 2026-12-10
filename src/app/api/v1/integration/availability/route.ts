import { getStoreAvailability } from "@/modules/reservations/availability";
import { AvailabilityQuery } from "@/modules/reservations/schemas";
import { handleApi, jsonResponse, readQuery } from "@/server/http";
import { requireIntegration } from "@/server/integration-auth";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const { store } = await requireIntegration(request, {
      requestId,
      scope: "inventory:read",
      rateLimitBucket: "integration_general",
    });
    const query = readQuery(request, AvailabilityQuery);
    return jsonResponse(
      await getStoreAvailability(store.id, query.variantIds),
      { requestId },
    );
  });
}
