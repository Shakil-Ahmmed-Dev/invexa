import { AppError, ProblemCode } from "./errors";

interface PostgresError {
  code?: string;
  constraint?: string;
}

/**
 * Drizzle wraps driver errors (`DrizzleQueryError`) with the original
 * `PostgresError` on `cause`, so walk the chain to find a SQLSTATE code.
 */
function asPostgresError(error: unknown): PostgresError | null {
  let current = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (typeof current === "object" && current !== null && "code" in current) {
      return current as PostgresError;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

export function isUniqueViolation(error: unknown): boolean {
  return asPostgresError(error)?.code === "23505";
}

export function isForeignKeyViolation(error: unknown): boolean {
  return asPostgresError(error)?.code === "23503";
}

/**
 * Map expected database constraint failures to stable API errors and rethrow
 * anything else. Services call this in a catch block around writes.
 */
export function mapWriteError(
  error: unknown,
  options: { conflictDetail?: string },
): never {
  if (isUniqueViolation(error)) {
    throw new AppError(
      409,
      ProblemCode.CONFLICT,
      "Conflict",
      options.conflictDetail ?? "A record with those unique values already exists.",
    );
  }
  if (isForeignKeyViolation(error)) {
    throw new AppError(
      422,
      ProblemCode.VALIDATION_FAILED,
      "Invalid reference",
      "A referenced record does not exist.",
    );
  }
  throw error;
}
