import { createHash, randomBytes } from "node:crypto";
import { timingSafeEqual } from "@/server/http";

const API_KEY_PATTERN = /^(invx_[0-9a-f]{12})\.([A-Za-z0-9_-]{32,128})$/;

export interface GeneratedApiKey {
  apiKey: string;
  keyPrefix: string;
  keyHash: string;
}

/** Hash a plaintext API key using SHA-256 hex digest. */
export function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey, "utf8").digest("hex");
}

/** Generate a new one-time API key, its searchable prefix, and its SHA-256 hash. */
export function generateApiKey(): GeneratedApiKey {
  const keyPrefix = `invx_${randomBytes(6).toString("hex")}`;
  const secret = randomBytes(32).toString("base64url");
  const apiKey = `${keyPrefix}.${secret}`;
  return {
    apiKey,
    keyPrefix,
    keyHash: hashApiKey(apiKey),
  };
}

/** Parse and validate an API key's wire format without checking the database. */
export function parseApiKey(
  raw: string,
): { keyPrefix: string; apiKey: string } | null {
  const trimmed = raw.trim();
  const match = API_KEY_PATTERN.exec(trimmed);
  if (!match) return null;
  return {
    keyPrefix: match[1],
    apiKey: trimmed,
  };
}

/** Constant-time verification of a plaintext API key against a stored SHA-256 hex hash. */
export function verifyApiKeyHash(apiKey: string, expectedHash: string): boolean {
  const actualHash = hashApiKey(apiKey);
  return timingSafeEqual(actualHash, expectedHash);
}
