import { ulid } from "ulid";
import { logger } from "./logger";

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
  CONFLICT: "CONFLICT",
  INVALID_CURSOR: "INVALID_CURSOR",
  CATEGORY_CYCLE_DETECTED: "CATEGORY_CYCLE_DETECTED",
  UNIT_DIMENSION_MISMATCH: "UNIT_DIMENSION_MISMATCH",
  CONVERSION_FACTOR_INVALID: "CONVERSION_FACTOR_INVALID",
  INVALID_PRICE: "INVALID_PRICE",
  STORE_PRODUCT_PRICE_REQUIRED: "STORE_PRODUCT_PRICE_REQUIRED",
  STORE_SETTINGS_MISSING: "STORE_SETTINGS_MISSING",
  STORE_ARCHIVED: "STORE_ARCHIVED",
  STORE_REPRICING_REQUIRED: "STORE_REPRICING_REQUIRED",
  RESERVATION_POLICY_UNSUPPORTED: "RESERVATION_POLICY_UNSUPPORTED",
  WAREHOUSE_ARCHIVED: "WAREHOUSE_ARCHIVED",
  WAREHOUSE_IN_USE: "WAREHOUSE_IN_USE",
  WAREHOUSE_ACCESS_DENIED: "WAREHOUSE_ACCESS_DENIED",
  INSUFFICIENT_STOCK: "INSUFFICIENT_STOCK",
  TRACKING_MODE_MISMATCH: "TRACKING_MODE_MISMATCH",
  TRACKING_MODE_LOCKED: "TRACKING_MODE_LOCKED",
  QUANTITY_OUT_OF_RANGE: "QUANTITY_OUT_OF_RANGE",
  PRODUCT_NOT_AVAILABLE_IN_STORE: "PRODUCT_NOT_AVAILABLE_IN_STORE",
  RESERVATION_NOT_ACTIVE: "RESERVATION_NOT_ACTIVE",
  RESERVATION_EXPIRED: "RESERVATION_EXPIRED",
  FULFILLMENT_EXCEEDS_RESERVED: "FULFILLMENT_EXCEEDS_RESERVED",
  RATE_LIMIT_EXCEEDED: "RATE_LIMIT_EXCEEDED",
  IDEMPOTENCY_KEY_REQUIRED: "IDEMPOTENCY_KEY_REQUIRED",
  IDEMPOTENCY_IN_PROGRESS: "IDEMPOTENCY_IN_PROGRESS",
  IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY:
    "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY",
  INSUFFICIENT_SCOPE: "INSUFFICIENT_SCOPE",
  CREDENTIAL_REVOKED: "CREDENTIAL_REVOKED",
  CREDENTIAL_EXPIRED: "CREDENTIAL_EXPIRED",
  INTEGRATION_CLIENT_INACTIVE: "INTEGRATION_CLIENT_INACTIVE",
  INTEGRATION_CLIENT_ARCHIVED: "INTEGRATION_CLIENT_ARCHIVED",
  INVALID_WEBHOOK_URL: "INVALID_WEBHOOK_URL",
  WEBHOOK_ENDPOINT_INACTIVE: "WEBHOOK_ENDPOINT_INACTIVE",
  RETURN_FULFILLMENT_MISMATCH: "RETURN_FULFILLMENT_MISMATCH",
  ERP_ADAPTER_NOT_FOUND: "ERP_ADAPTER_NOT_FOUND",
  EXTERNAL_PRODUCT_UNMAPPED: "EXTERNAL_PRODUCT_UNMAPPED",
  IMPORT_BATCH_NOT_EXECUTABLE: "IMPORT_BATCH_NOT_EXECUTABLE",
  IMPORT_BATCH_NOT_CANCELLABLE: "IMPORT_BATCH_NOT_CANCELLABLE",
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
 * Domain/HTTP error with a stable problem code. Services throw this; route
 * handlers translate it into a problem+json response.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: ProblemCodeValue | string;
  readonly title: string;
  readonly detail?: string;
  readonly errors?: unknown;
  readonly headers?: Record<string, string>;

  constructor(
    status: number,
    code: ProblemCodeValue | string,
    title: string,
    detail?: string,
    errors?: unknown,
    headers?: Record<string, string>,
  ) {
    super(detail ?? title);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.title = title;
    this.detail = detail;
    this.errors = errors;
    this.headers = headers;
  }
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

/**
 * Convert a thrown error into a problem+json response. Unknown errors are
 * logged and reported as a generic 500 without leaking internals.
 */
export function toProblemResponse(
  error: unknown,
  options: { requestId: string; instance: string },
): Response {
  if (error instanceof AppError) {
    return problemResponse(error.status, error.code, error.title, {
      ...(error.detail ? { detail: error.detail } : {}),
      ...(error.errors !== undefined ? { errors: error.errors } : {}),
      ...(error.headers ? { headers: error.headers } : {}),
      instance: options.instance,
      requestId: options.requestId,
    });
  }

  logger.error("api.unhandled_error", {
    requestId: options.requestId,
    instance: options.instance,
    error: error instanceof Error ? error.message : String(error),
  });

  return problemResponse(
    500,
    ProblemCode.INTERNAL_ERROR,
    "Internal server error",
    {
      detail: "An unexpected error occurred.",
      instance: options.instance,
      requestId: options.requestId,
    },
  );
}
