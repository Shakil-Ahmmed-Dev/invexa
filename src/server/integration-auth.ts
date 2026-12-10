import {
  authenticateApiKey,
  type AuthenticatedIntegration,
} from "@/modules/integrations/credentials";
import type { IntegrationScope } from "@/modules/integrations/schemas";
import type { Actor } from "./audit";
import { AppError, ProblemCode } from "./errors";
import { enforceRateLimit } from "./rate-limit";

export interface IntegrationContext extends AuthenticatedIntegration {
  actor: Actor;
}

/**
 * Extract an integration API key from `X-Api-Key` or `Authorization: Bearer <token>`.
 */
export function extractApiKey(request: Request): string | null {
  const xApiKey = request.headers.get("x-api-key")?.trim();
  if (xApiKey) return xApiKey;

  const auth = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  const bearer = match?.[1]?.trim();
  return bearer && bearer.length > 0 ? bearer : null;
}

/**
 * Authenticate an integration API key, enforce scope/store status/rate limit,
 * and return the server-derived store and INTEGRATION actor.
 */
export async function requireIntegration(
  request: Request,
  options: {
    requestId: string;
    scope?: IntegrationScope;
    write?: boolean;
    rateLimitBucket?: "integration_general" | "integration_stock";
  },
): Promise<IntegrationContext> {
  const rawKey = extractApiKey(request);
  if (!rawKey) {
    throw new AppError(
      401,
      ProblemCode.UNAUTHORIZED,
      "Unauthorized",
      "An integration API key is required.",
    );
  }

  const authenticated = await authenticateApiKey(rawKey);

  if (
    options.scope &&
    !authenticated.credential.scopes.includes(options.scope)
  ) {
    throw new AppError(
      403,
      ProblemCode.INSUFFICIENT_SCOPE,
      "Insufficient scope",
      `Credential does not hold the required "${options.scope}" scope.`,
    );
  }

  if (options.write && authenticated.store.status === "ARCHIVED") {
    throw new AppError(
      409,
      ProblemCode.STORE_ARCHIVED,
      "Store archived",
      "Archived stores cannot be modified.",
    );
  }

  await enforceRateLimit({
    identityType: "INTEGRATION_CREDENTIAL",
    identityId: authenticated.credential.id,
    bucket: options.rateLimitBucket ?? "integration_general",
  });

  return {
    ...authenticated,
    actor: {
      userId: authenticated.credential.id,
      actorType: "INTEGRATION",
      requestId: options.requestId,
    },
  };
}
