import { recordReturn } from "@/modules/returns/returns";
import { IntegrationReturnCreate } from "@/modules/returns/schemas";
import { handleApi, parseJsonString } from "@/server/http";
import { withIdempotency } from "@/server/idempotency";
import { requireIntegration } from "@/server/integration-auth";

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const { credential, store, actor } = await requireIntegration(request, {
      requestId,
      scope: "returns:write",
      write: true,
      rateLimitBucket: "integration_stock",
    });
    return withIdempotency(
      request,
      { credentialId: credential.id, requestId },
      async (rawBody) => {
        const body = parseJsonString(rawBody, IntegrationReturnCreate);
        const created = await recordReturn(actor, store.id, body);
        return {
          status: 201,
          body: created as unknown as Record<string, unknown>,
        };
      },
    );
  });
}
