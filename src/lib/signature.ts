import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const WEBHOOK_REPLAY_TOLERANCE_SECONDS = 300;
export const WEBHOOK_SECRET_ROTATION_GRACE_MS = 24 * 60 * 60 * 1000;

export const WEBHOOK_EVENT_ID_HEADER = "x-invexa-event-id";
export const WEBHOOK_EVENT_TYPE_HEADER = "x-invexa-event-type";
export const WEBHOOK_DELIVERY_ID_HEADER = "x-invexa-delivery-id";
export const WEBHOOK_TIMESTAMP_HEADER = "x-invexa-timestamp";
export const WEBHOOK_SIGNATURE_HEADER = "x-invexa-signature";

/** Generate a cryptographically random webhook signing secret (`whsec_<64-hex>`). */
export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString("hex")}`;
}

/** Compute hex-encoded HMAC-SHA256 over `${timestampSeconds}.${rawBody}`. */
export function signWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSeconds: number,
): string {
  return createHmac("sha256", secret)
    .update(`${timestampSeconds}.${rawBody}`, "utf8")
    .digest("hex");
}

/**
 * Build the `X-Invexa-Signature` header (`v1=<hex>,v1=<hex>`), supporting
 * multiple active signing secrets during secret rotation grace windows.
 */
export function buildSignatureHeader(
  rawBody: string,
  timestampSeconds: number,
  secrets: string[],
): string {
  return secrets
    .filter((s) => s.length > 0)
    .map((secret) => `v1=${signWebhookPayload(rawBody, secret, timestampSeconds)}`)
    .join(",");
}

/**
 * Verify an incoming Invexa webhook request using HMAC-SHA256 and a 5-minute
 * replay-protection window.
 */
export function verifyWebhookSignature(options: {
  rawBody: string;
  signatureHeader: string;
  timestampHeader: string;
  secrets: string[];
  nowSeconds?: number;
  toleranceSeconds?: number;
}): boolean {
  const tsTrimmed = options.timestampHeader.trim();
  if (!/^\d+$/.test(tsTrimmed)) {
    return false;
  }

  const timestampSeconds = Number.parseInt(tsTrimmed, 10);
  if (!Number.isSafeInteger(timestampSeconds)) {
    return false;
  }

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const toleranceSeconds =
    options.toleranceSeconds ?? WEBHOOK_REPLAY_TOLERANCE_SECONDS;

  if (Math.abs(nowSeconds - timestampSeconds) > toleranceSeconds) {
    return false;
  }

  const signatures = options.signatureHeader
    .split(",")
    .map((part) => part.trim())
    .filter((part) => /^v1=[0-9a-f]{64}$/i.test(part))
    .map((part) => Buffer.from(part.slice(3).toLowerCase(), "hex"));

  if (signatures.length === 0) {
    return false;
  }

  for (const secret of options.secrets) {
    if (!secret) continue;
    const expected = Buffer.from(
      signWebhookPayload(options.rawBody, secret, timestampSeconds),
      "hex",
    );
    for (const candidate of signatures) {
      if (
        candidate.length === expected.length &&
        timingSafeEqual(candidate, expected)
      ) {
        return true;
      }
    }
  }

  return false;
}
