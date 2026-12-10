import { REQUEST_ID_HEADER } from "./errors";

/**
 * JSON success response that always echoes the request id so clients and logs
 * can be correlated.
 */
export function jsonResponse(
  body: unknown,
  init: { status?: number; requestId?: string; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(init.requestId ? { [REQUEST_ID_HEADER]: init.requestId } : {}),
      ...init.headers,
    },
  });
}

/** Constant-time string comparison that tolerates unequal lengths. */
export function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  const max = Math.max(aBytes.length, bBytes.length);
  // Seed the diff with the length difference so unequal inputs never match.
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < max; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}
