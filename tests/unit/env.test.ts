import { describe, expect, it } from "vitest";
import { parseEnv } from "@/server/env";

const VALID_BASE_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  DATABASE_URL: "postgres://postgres:postgres@localhost:5432/invexa_dev",
  BETTER_AUTH_SECRET: "a".repeat(32),
};

describe("parseEnv", () => {
  it("treats empty and whitespace-only optional vars as undefined", () => {
    const raw: NodeJS.ProcessEnv = {
      ...VALID_BASE_ENV,
      DIRECT_DATABASE_URL: "",
      ALERT_WEBHOOK_URL: "   ",
      BETTER_AUTH_URL: "",
      CRON_SECRET: "",
      OWNER_EMAIL: "",
      OWNER_PASSWORD: "",
      OWNER_NAME: "",
    };

    const env = parseEnv(raw);

    expect(env.DIRECT_DATABASE_URL).toBeUndefined();
    expect(env.ALERT_WEBHOOK_URL).toBeUndefined();
    expect(env.BETTER_AUTH_URL).toBeUndefined();
    expect(env.CRON_SECRET).toBeUndefined();
    expect(env.OWNER_EMAIL).toBeUndefined();
    expect(env.OWNER_PASSWORD).toBeUndefined();
    expect(env.OWNER_NAME).toBeUndefined();
    // Ensure input object was not mutated.
    expect(raw.DIRECT_DATABASE_URL).toBe("");
    expect(raw.ALERT_WEBHOOK_URL).toBe("   ");
  });

  it("falls back to defaults when defaulted vars are empty strings", () => {
    const env = parseEnv({
      ...VALID_BASE_ENV,
      APP_URL: "",
      LOG_LEVEL: "",
      TICK_MAX_JOBS: "",
      RATE_LIMIT_DASHBOARD_PER_MIN: "",
    });

    expect(env.APP_URL).toBe("http://localhost:3000");
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.TICK_MAX_JOBS).toBe(50);
    expect(env.RATE_LIMIT_DASHBOARD_PER_MIN).toBe(600);
  });

  it("preserves valid non-empty optional vars", () => {
    const env = parseEnv({
      ...VALID_BASE_ENV,
      DIRECT_DATABASE_URL: "postgres://postgres:postgres@localhost:5432/invexa_direct",
      ALERT_WEBHOOK_URL: "https://hooks.example.com/alerts",
    });

    expect(env.DIRECT_DATABASE_URL).toBe(
      "postgres://postgres:postgres@localhost:5432/invexa_direct",
    );
    expect(env.ALERT_WEBHOOK_URL).toBe("https://hooks.example.com/alerts");
  });

  it("throws when a non-empty optional var is invalid", () => {
    expect(() =>
      parseEnv({
        ...VALID_BASE_ENV,
        ALERT_WEBHOOK_URL: "not-a-url",
      }),
    ).toThrow();
  });

  it("throws when required vars are empty strings", () => {
    expect(() =>
      parseEnv({
        ...VALID_BASE_ENV,
        DATABASE_URL: "",
      }),
    ).toThrow();

    expect(() =>
      parseEnv({
        ...VALID_BASE_ENV,
        BETTER_AUTH_SECRET: "",
      }),
    ).toThrow();
  });
});
