import { z } from "zod";
import {
  AppError,
  getRequestId,
  ProblemCode,
  REQUEST_ID_HEADER,
  toProblemResponse,
} from "./errors";
import { logger } from "./logger";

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

/** 204 response that still carries the correlation id. */
export function emptyResponse(requestId: string): Response {
  return new Response(null, {
    status: 204,
    headers: { [REQUEST_ID_HEADER]: requestId },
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

/**
 * Route handler helper: resolves the request id/instance, runs the handler and
 * maps thrown errors to problem+json. Keeps every handler free of try/catch.
 */
export async function handleApi(
  request: Request,
  handler: (context: { requestId: string; instance: string }) => Promise<Response>,
): Promise<Response> {
  const startedAt = Date.now();
  const requestId = getRequestId(request);
  const instance = new URL(request.url).pathname;
  let response: Response;
  try {
    response = await handler({ requestId, instance });
  } catch (error) {
    response = toProblemResponse(error, { requestId, instance });
  }

  const telemetry = {
    requestId,
    method: request.method,
    path: instance,
    status: response.status,
    durationMs: Date.now() - startedAt,
  };
  if (response.status >= 500) {
    logger.error("http.request", telemetry);
  } else if (response.status === 429) {
    logger.warn("http.request", telemetry);
  } else {
    logger.info("http.request", telemetry);
  }

  return response;
}

/** Parse a raw JSON string against a Zod schema, mapping failures to 400. */
export function parseJsonString<T>(raw: string, schema: z.ZodType<T>): T {
  if (raw.trim().length === 0) {
    throw new AppError(
      400,
      ProblemCode.BAD_REQUEST,
      "Invalid request body",
      "A JSON request body is required.",
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError(
      400,
      ProblemCode.BAD_REQUEST,
      "Invalid request body",
      "Body must be valid JSON.",
    );
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new AppError(
      400,
      ProblemCode.VALIDATION_FAILED,
      "Invalid request body",
      "Body does not match the endpoint contract.",
      result.error.issues,
    );
  }
  return result.data;
}

/**
 * Parse an optional raw JSON string against a Zod schema; an empty string is
 * validated as `{}`.
 */
export function parseOptionalJsonString<T>(raw: string, schema: z.ZodType<T>): T {
  let parsed: unknown = {};
  if (raw.trim().length > 0) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new AppError(
        400,
        ProblemCode.BAD_REQUEST,
        "Invalid request body",
        "Body must be valid JSON.",
      );
    }
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new AppError(
      400,
      ProblemCode.VALIDATION_FAILED,
      "Invalid request body",
      "Body does not match the endpoint contract.",
      result.error.issues,
    );
  }
  return result.data;
}

/** Parse a JSON request body against a Zod schema, mapping failures to 400. */
export async function readJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<T> {
  return parseJsonString(await request.text(), schema);
}

/**
 * Parse an optional JSON request body against a Zod schema; an empty body is
 * validated as `{}`.
 */
export async function readOptionalJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<T> {
  return parseOptionalJsonString(await request.text(), schema);
}

/** Parse query parameters against a Zod schema, mapping failures to 400. */
export function readQuery<T>(request: Request, schema: z.ZodType<T>): T {
  const raw: Record<string, string> = {};
  new URL(request.url).searchParams.forEach((value, key) => {
    // First occurrence wins; repeated parameters are not part of the contract.
    if (!(key in raw)) raw[key] = value;
  });

  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new AppError(
      400,
      ProblemCode.VALIDATION_FAILED,
      "Invalid query parameters",
      "Query string does not match the endpoint contract.",
      result.error.issues,
    );
  }
  return result.data;
}

const UserIdSchema = z.string().min(1).max(255);

/** Validate a Better Auth user id path parameter (opaque string, not a UUID). */
export function readUserIdParam(value: string): string {
  const result = UserIdSchema.safeParse(value);
  if (!result.success) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Not found",
      `No user exists with id "${value}".`,
    );
  }
  return result.data;
}

const UuidSchema = z.uuid();

/** Validate a UUID path parameter. Invalid ids are reported as 404. */
export function readUuidParam(value: string, field: string): string {
  const result = UuidSchema.safeParse(value);
  if (!result.success) {
    throw new AppError(
      404,
      ProblemCode.NOT_FOUND,
      "Not found",
      `No resource exists for ${field} "${value}".`,
    );
  }
  return result.data;
}
