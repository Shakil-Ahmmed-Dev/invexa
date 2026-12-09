import { ulid } from "ulid";

export const REQUEST_ID_HEADER = "x-request-id";

/** Stable, machine-readable problem codes. Extend as domains are added. */
export const ProblemCode = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  BAD_REQUEST: "BAD_REQUEST",
  VALIDATION_FAILED: "VALIDATION_FAILED",
  INTERNAL_ERROR: "INTERNAL_ERROR",
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
  METHOD_NOT_ALLOWED: "METHOD_NOT_ALLOWED",
  IDEMPOTENCY_IN_PROGRESS: "IDEMPOTENCY_IN_PROGRESS",
  IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY:
    "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY",
} as const;

export type ProblemCodeValue = (typeof ProblemCode)[keyof typeof ProblemCode];

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: ProblemCodeValue | string;
  detail?: string;
  instance?: string;
  requestId?: string;
  errors?: unknown;
}

export function getRequestId(request: Request): string {
  return request.headers.get(REQUEST_ID_HEADER) ?? ulid();
}

/**
 * RFC 9457 `application/problem+json` response.
 */
export function problemResponse(
  status: number,
  code: ProblemCodeValue | string,
  title: string,
  options: {
    detail?: string;
    instance?: string;
    requestId?: string;
    errors?: unknown;
    headers?: Record<string, string>;
  } = {},
): Response {
  const body: ProblemDetails = {
    type: `https://invexa.app/problems/${String(code).toLowerCase()}`,
    title,
    status,
    code,
    ...(options.detail ? { detail: options.detail } : {}),
    ...(options.instance ? { instance: options.instance } : {}),
    ...(options.requestId ? { requestId: options.requestId } : {}),
    ...(options.errors !== undefined ? { errors: options.errors } : {}),
  };

  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/problem+json; charset=utf-8",
      ...(options.requestId ? { [REQUEST_ID_HEADER]: options.requestId } : {}),
      ...options.headers,
    },
  });
}
