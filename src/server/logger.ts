type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|authorization|api[_-]?key|key[_-]?hash|cookie|credential|private[_-]?key/i;

const INVX_KEY_PATTERN = /invx_[0-9a-fA-F]{12}\.[A-Za-z0-9_-]+/g;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi;

export function redactString(value: string): string {
  return value
    .replace(INVX_KEY_PATTERN, "invx_[REDACTED]")
    .replace(BEARER_PATTERN, "Bearer [REDACTED]");
}

function redactValue(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === "string") {
    return redactString(value);
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    return value.map((item) => redactValue(item, seen));
  }
  if (value !== null && typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactValue(v, seen);
      }
    }
    return out;
  }
  return value;
}

export function redactContext(
  context: Record<string, unknown>,
): Record<string, unknown> {
  return redactValue(context, new WeakSet<object>()) as Record<string, unknown>;
}

function currentLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL ?? "info").toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
    return raw;
  }
  return "info";
}

function emit(level: LogLevel, message: string, context?: Record<string, unknown>) {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[currentLevel()]) return;
  const safeContext = context ? redactContext(context) : undefined;
  const line = JSON.stringify({
    level,
    message,
    time: new Date().toISOString(),
    ...safeContext,
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

/**
 * Structured logger. Never pass secrets, raw API keys, passwords or full
 * request bodies here. Automatic redaction is applied as a defence-in-depth layer.
 */
export const logger = {
  debug: (message: string, context?: Record<string, unknown>) =>
    emit("debug", message, context),
  info: (message: string, context?: Record<string, unknown>) =>
    emit("info", message, context),
  warn: (message: string, context?: Record<string, unknown>) =>
    emit("warn", message, context),
  error: (message: string, context?: Record<string, unknown>) =>
    emit("error", message, context),
  child: (baseContext: Record<string, unknown>) => ({
    debug: (message: string, context?: Record<string, unknown>) =>
      emit("debug", message, { ...baseContext, ...context }),
    info: (message: string, context?: Record<string, unknown>) =>
      emit("info", message, { ...baseContext, ...context }),
    warn: (message: string, context?: Record<string, unknown>) =>
      emit("warn", message, { ...baseContext, ...context }),
    error: (message: string, context?: Record<string, unknown>) =>
      emit("error", message, { ...baseContext, ...context }),
  }),
};
