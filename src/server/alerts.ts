import { logger, redactContext } from "./logger";

export type AlertSeverity = "warning" | "critical";

export interface OpsAlert {
  code: string;
  severity: AlertSeverity;
  message: string;
  value?: number;
  threshold?: number;
  context?: Record<string, unknown>;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Log an operational alert and optionally forward it to `ALERT_WEBHOOK_URL`
 * on a best-effort basis. Never throws.
 */
export async function emitAlert(
  alert: OpsAlert,
  options?: { fetchImpl?: typeof fetch; webhookUrl?: string },
): Promise<void> {
  const logPayload = {
    code: alert.code,
    severity: alert.severity,
    alertMessage: alert.message,
    ...(alert.value !== undefined ? { value: alert.value } : {}),
    ...(alert.threshold !== undefined ? { threshold: alert.threshold } : {}),
    ...(alert.context ? { context: alert.context } : {}),
  };

  if (alert.severity === "critical") {
    logger.error("alert.triggered", logPayload);
  } else {
    logger.warn("alert.triggered", logPayload);
  }

  const url = (options?.webhookUrl ?? process.env.ALERT_WEBHOOK_URL)?.trim();
  if (!url || !isValidHttpUrl(url)) {
    return;
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const body = JSON.stringify({
      service: "invexa",
      timestamp: new Date().toISOString(),
      ...redactContext(alert as unknown as Record<string, unknown>),
    });
    const response = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) {
      logger.warn("alert.webhook_failed", {
        code: alert.code,
        status: response.status,
      });
    }
  } catch (error) {
    logger.warn("alert.webhook_failed", {
      code: alert.code,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
