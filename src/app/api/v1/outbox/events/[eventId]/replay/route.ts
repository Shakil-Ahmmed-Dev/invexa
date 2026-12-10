import { replayOutboxEvent } from "@/modules/outbox/delivery";
import { OutboxEventReplayInput } from "@/modules/outbox/schemas";
import { requireGlobalAdmin } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readOptionalJsonBody,
} from "@/server/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  return handleApi(request, async ({ requestId }) => {
    const user = await requireGlobalAdmin(request, "replay outbox event");
    const body = await readOptionalJsonBody(request, OutboxEventReplayInput);
    const result = await replayOutboxEvent(
      { userId: user.id, requestId },
      eventId,
      body,
    );
    return jsonResponse(result, { requestId });
  });
}
