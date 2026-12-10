import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_OPS_ALERT_THRESHOLDS,
  evaluateOpsAlerts,
  type OpsMetricCounts,
} from "@/modules/ops/metrics";
import { emitAlert } from "@/server/alerts";
import { logger, redactContext, redactString } from "@/server/logger";
import { getBucketLimit } from "@/server/rate-limit";

function baseSnapshot(overrides: Partial<OpsMetricCounts> = {}): OpsMetricCounts {
  return {
    outbox: {
      pendingCount: 0,
      dueNowCount: 0,
      deadLetterCount: 0,
      oldestPendingAgeSeconds: null,
      ...overrides.outbox,
    },
    reservations: {
      openCount: 0,
      overdueCount: 0,
      ...overrides.reservations,
    },
    integrations: {
      activeClients: 0,
      activeCredentials: 0,
      expiringCredentials24h: 0,
      activeWebhookEndpoints: 0,
      idempotencyKeysActive: 0,
      idempotencyKeysExpired: 0,
      rateLimitHitsLastHour: 0,
      ...overrides.integrations,
    },
  };
}

describe("logger redaction", () => {
  it("redacts Invexa API keys and Bearer tokens in strings", () => {
    const raw =
      "Failed with Authorization: Bearer super.secret.jwt and key invx_0123456789ab.mySecretPart_99";
    const redacted = redactString(raw);
    expect(redacted).not.toContain("super.secret.jwt");
    expect(redacted).not.toContain("mySecretPart_99");
    expect(redacted).toContain("Bearer [REDACTED]");
    expect(redacted).toContain("invx_[REDACTED]");
  });

  it("redacts sensitive keys recursively, serializes errors safely, and handles circular refs", () => {
    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;

    const redacted = redactContext({
      password: "Password123!",
      nested: {
        signingSecret: "whsec_secret",
        apiKey: "invx_abcdef012345.secretValue",
        safeField: "visible",
      },
      err: new Error("Bearer abcdef12345 failed"),
      circular,
      items: [{ token: "tok_123" }, "invx_112233445566.secret"],
    });

    expect(redacted.password).toBe("[REDACTED]");
    expect(redacted.nested).toEqual({
      signingSecret: "[REDACTED]",
      apiKey: "[REDACTED]",
      safeField: "visible",
    });
    expect(redacted.err).toEqual({
      name: "Error",
      message: "Bearer [REDACTED] failed",
    });
    expect((redacted.circular as Record<string, unknown>).self).toBe("[Circular]");
    expect(redacted.items).toEqual([
      { token: "[REDACTED]" },
      "invx_[REDACTED]",
    ]);
  });

  it("supports child loggers with merged context", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const child = logger.child({ requestId: "req-1", apiKey: "secret-key" });
      child.info("test.event", { step: "done" });
      expect(spy).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(spy.mock.calls[0]?.[0] as string) as Record<
        string,
        unknown
      >;
      expect(parsed.requestId).toBe("req-1");
      expect(parsed.apiKey).toBe("[REDACTED]");
      expect(parsed.step).toBe("done");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("evaluateOpsAlerts", () => {
  it("returns ok with no alerts when all metrics are healthy", () => {
    const result = evaluateOpsAlerts(baseSnapshot());
    expect(result).toEqual({ status: "ok", alerts: [] });
  });

  it("returns degraded for warning thresholds", () => {
    const result = evaluateOpsAlerts(
      baseSnapshot({
        outbox: {
          pendingCount: 55,
          dueNowCount: DEFAULT_OPS_ALERT_THRESHOLDS.outboxDueBacklogWarning,
          deadLetterCount: 0,
          oldestPendingAgeSeconds:
            DEFAULT_OPS_ALERT_THRESHOLDS.outboxPendingAgeWarningSeconds,
        },
        reservations: {
          openCount: 30,
          overdueCount: DEFAULT_OPS_ALERT_THRESHOLDS.reservationsOverdueWarning,
        },
        integrations: {
          activeClients: 1,
          activeCredentials: 1,
          expiringCredentials24h:
            DEFAULT_OPS_ALERT_THRESHOLDS.credentialsExpiring24hWarning,
          activeWebhookEndpoints: 1,
          idempotencyKeysActive: 10,
          idempotencyKeysExpired:
            DEFAULT_OPS_ALERT_THRESHOLDS.idempotencyExpiredWarning,
          rateLimitHitsLastHour: 0,
        },
      }),
    );

    expect(result.status).toBe("degraded");
    expect(result.alerts.map((a) => a.code)).toEqual([
      "OUTBOX_BACKLOG_LAG",
      "OUTBOX_DUE_BACKLOG",
      "RESERVATIONS_OVERDUE",
      "CREDENTIALS_EXPIRING_SOON",
      "IDEMPOTENCY_CLEANUP_LAG",
    ]);
    expect(result.alerts.every((a) => a.severity === "warning")).toBe(true);
  });

  it("returns critical when dead letters or critical outbox lag exist", () => {
    const result = evaluateOpsAlerts(
      baseSnapshot({
        outbox: {
          pendingCount: 5,
          dueNowCount: 5,
          deadLetterCount: 2,
          oldestPendingAgeSeconds:
            DEFAULT_OPS_ALERT_THRESHOLDS.outboxPendingAgeCriticalSeconds,
        },
      }),
    );

    expect(result.status).toBe("critical");
    expect(result.alerts.map((a) => [a.code, a.severity])).toEqual([
      ["OUTBOX_DEAD_LETTERS", "critical"],
      ["OUTBOX_BACKLOG_LAG", "critical"],
    ]);
  });
});

describe("emitAlert", () => {
  it("logs and posts redacted alert payload when webhook URL is provided", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    try {
      await emitAlert(
        {
          code: "INVENTORY_DRIFT_DETECTED",
          severity: "critical",
          message: "Drift detected",
          value: 1,
          threshold: 1,
          context: { token: "secret-should-redact" },
        },
        {
          webhookUrl: "https://hooks.example.test/alerts",
          fetchImpl: fetchMock as unknown as typeof fetch,
        },
      );

      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [, init] = fetchMock.mock.calls[0] as unknown as [
        string,
        RequestInit,
      ];
      const payload = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(payload.service).toBe("invexa");
      expect(payload.code).toBe("INVENTORY_DRIFT_DETECTED");
      expect((payload.context as Record<string, unknown>).token).toBe("[REDACTED]");
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("never throws when webhook returns non-2xx or rejects", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(
        emitAlert(
          {
            code: "TEST_WARN",
            severity: "warning",
            message: "Test",
          },
          {
            webhookUrl: "https://hooks.example.test/fail",
            fetchImpl: (async () =>
              new Response("fail", { status: 500 })) as unknown as typeof fetch,
          },
        ),
      ).resolves.toBeUndefined();

      await expect(
        emitAlert(
          {
            code: "TEST_ERR",
            severity: "warning",
            message: "Test",
          },
          {
            webhookUrl: "https://hooks.example.test/err",
            fetchImpl: (async () => {
              throw new Error("network down");
            }) as unknown as typeof fetch,
          },
        ),
      ).resolves.toBeUndefined();

      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe("getBucketLimit", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("returns defaults when env vars are unset or invalid and respects valid overrides", () => {
    delete process.env.RATE_LIMIT_INTEGRATION_GENERAL_PER_MIN;
    delete process.env.RATE_LIMIT_INTEGRATION_STOCK_CHANGING_PER_MIN;
    delete process.env.RATE_LIMIT_DASHBOARD_PER_MIN;

    expect(getBucketLimit("integration_general")).toBe(300);
    expect(getBucketLimit("integration_stock")).toBe(60);
    expect(getBucketLimit("dashboard")).toBe(600);

    process.env.RATE_LIMIT_INTEGRATION_GENERAL_PER_MIN = "450";
    process.env.RATE_LIMIT_INTEGRATION_STOCK_CHANGING_PER_MIN = "-5";
    process.env.RATE_LIMIT_DASHBOARD_PER_MIN = "not-a-number";

    expect(getBucketLimit("integration_general")).toBe(450);
    expect(getBucketLimit("integration_stock")).toBe(60);
    expect(getBucketLimit("dashboard")).toBe(600);
  });
});
