// R13 — Webhook signature (Greenlight contract, `greenlightSignature`).
// Pure: "now" is a parameter. Never log the secret or the signature.
import { createHmac, timingSafeEqual } from "node:crypto";

/** Maximum distance between the signed timestamp and now, in either direction (inclusive). */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

const PREFIX = "sha256=";
const TIMESTAMP_PATTERN = /^[0-9]+$/;

/** `sha256=` + lowercase hex HMAC-SHA256 of `<timestamp>.<raw body>` with `secret`. */
export function signWebhookBody(secret: string, timestamp: string, rawBody: string): string {
  return PREFIX + createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

export type SignatureCheckInput = {
  secret: string;
  /** `X-Greenlight-Timestamp` header, Unix seconds; null when missing. */
  timestamp: string | null;
  /** `X-Greenlight-Signature` header; null when missing. */
  signature: string | null;
  /** The request body exactly as received, before JSON parsing. */
  rawBody: string;
  /** Current Unix time in seconds. */
  nowSeconds: number;
};

/** Why a webhook was rejected; safe to log (it contains no secret). */
export type SignatureRejection = "missing" | "timestamp" | "signature";

export type SignatureCheck = { valid: true } | { valid: false; reason: SignatureRejection };

/**
 * R13: valid only with a correct signature (constant-time comparison) AND a timestamp at
 * most 300 s away from now. An empty secret never validates.
 */
export function verifyWebhookSignature(input: SignatureCheckInput): SignatureCheck {
  const { secret, timestamp, signature, rawBody, nowSeconds } = input;
  if (!secret || timestamp === null || signature === null) return { valid: false, reason: "missing" };

  if (!TIMESTAMP_PATTERN.test(timestamp)) return { valid: false, reason: "timestamp" };
  if (Math.abs(nowSeconds - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) {
    return { valid: false, reason: "timestamp" };
  }

  const expected = Buffer.from(signWebhookBody(secret, timestamp, rawBody), "utf8");
  const received = Buffer.from(signature, "utf8");
  // timingSafeEqual needs equal lengths; the length of a valid signature is not a secret
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return { valid: false, reason: "signature" };
  }
  return { valid: true };
}
