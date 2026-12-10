import { describe, expect, it } from "vitest";
import {
  buildSignatureHeader,
  generateWebhookSecret,
  signWebhookPayload,
  verifyWebhookSignature,
  WEBHOOK_REPLAY_TOLERANCE_SECONDS,
} from "@/lib/signature";
import { decodeEventCursor, encodeEventCursor } from "@/modules/outbox/cursor";
import { validateWebhookUrl } from "@/modules/outbox/webhooks";

describe("webhook HMAC signatures", () => {
  it("signs and verifies a payload within the replay tolerance window", () => {
    const secret = generateWebhookSecret();
    expect(secret.startsWith("whsec_")).toBe(true);

    const rawBody = JSON.stringify({ id: "01JABC", type: "return.recorded" });
    const nowSeconds = 1_765_320_000;
    const signatureHeader = buildSignatureHeader(rawBody, nowSeconds, [secret]);

    expect(signatureHeader.startsWith("v1=")).toBe(true);
    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader,
        timestampHeader: String(nowSeconds),
        secrets: [secret],
        nowSeconds: nowSeconds + 60,
      }),
    ).toBe(true);
  });

  it("supports dual-secret signatures during secret rotation grace", () => {
    const oldSecret = generateWebhookSecret();
    const newSecret = generateWebhookSecret();
    const rawBody = '{"hello":"world"}';
    const ts = 1_765_320_000;

    const header = buildSignatureHeader(rawBody, ts, [newSecret, oldSecret]);
    expect(header.split(",")).toHaveLength(2);

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: header,
        timestampHeader: String(ts),
        secrets: [oldSecret],
        nowSeconds: ts,
      }),
    ).toBe(true);

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: header,
        timestampHeader: String(ts),
        secrets: [newSecret],
        nowSeconds: ts,
      }),
    ).toBe(true);
  });

  it("rejects stale timestamps, tampered bodies, and invalid signatures", () => {
    const secret = generateWebhookSecret();
    const rawBody = '{"event":"reservation.created"}';
    const ts = 1_765_320_000;
    const signatureHeader = `v1=${signWebhookPayload(rawBody, secret, ts)}`;

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader,
        timestampHeader: String(ts),
        secrets: [secret],
        nowSeconds: ts + WEBHOOK_REPLAY_TOLERANCE_SECONDS + 1,
      }),
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader,
        timestampHeader: String(ts),
        secrets: [secret],
        nowSeconds: ts - WEBHOOK_REPLAY_TOLERANCE_SECONDS - 1,
      }),
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        rawBody: '{"event":"reservation.cancelled"}',
        signatureHeader,
        timestampHeader: String(ts),
        secrets: [secret],
        nowSeconds: ts,
      }),
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader,
        timestampHeader: "not-a-timestamp",
        secrets: [secret],
        nowSeconds: ts,
      }),
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: "v1=deadbeef",
        timestampHeader: String(ts),
        secrets: [secret],
        nowSeconds: ts,
      }),
    ).toBe(false);
  });
});

describe("outbox event cursor & webhook URL validation", () => {
  it("round-trips event cursors and rejects malformed ones", () => {
    const encoded = encodeEventCursor(42);
    expect(decodeEventCursor(encoded)).toBe(42);

    expect(() => decodeEventCursor("not-valid-base64")).toThrowError();
    try {
      decodeEventCursor("not-valid-base64");
    } catch (error) {
      expect(error).toMatchObject({ status: 400, code: "INVALID_CURSOR" });
    }
  });

  it("validates webhook URLs", () => {
    expect(validateWebhookUrl("https://erp.example.com/webhooks/invexa")).toBe(
      "https://erp.example.com/webhooks/invexa",
    );
    expect(() => validateWebhookUrl("ftp://erp.example.com/hook")).toThrowError();
    expect(() =>
      validateWebhookUrl("https://user:pass@erp.example.com/hook"),
    ).toThrowError();
  });
});
