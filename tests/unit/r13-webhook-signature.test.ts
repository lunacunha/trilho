import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signWebhookBody, verifyWebhookSignature } from "@/lib/rules/webhook-signature";

// Fictional secret, used only in tests
const SECRET = "test-only-webhook-secret-not-real";
const TIMESTAMP = "1797416400";
const BODY = '{"eventId":"evt_0001","type":"new_version","sequence":1}';

/** Expected signature computed here, independently of the code under test. */
function expectedSignature(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

const valid = {
  secret: SECRET,
  timestamp: TIMESTAMP,
  signature: expectedSignature(SECRET, TIMESTAMP, BODY),
  rawBody: BODY,
  nowSeconds: 1797416400,
};

describe("R13 — Webhook signature", () => {
  it("R13: signWebhookBody gives sha256= + lowercase hex HMAC-SHA256 of '<timestamp>.<raw body>'", () => {
    const signature = signWebhookBody(SECRET, TIMESTAMP, BODY);
    expect(signature).toBe(expectedSignature(SECRET, TIMESTAMP, BODY));
    expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/);
  });

  it("R13: correct signature, same second → valid", () => {
    expect(verifyWebhookSignature(valid)).toEqual({ valid: true });
  });

  it("R13: timestamp 1797416400, now 1797416700 (+300 s) → valid", () => {
    expect(verifyWebhookSignature({ ...valid, nowSeconds: 1797416700 })).toEqual({ valid: true });
  });

  it("R13: timestamp 1797416400, now 1797416701 (+301 s) → invalid", () => {
    expect(verifyWebhookSignature({ ...valid, nowSeconds: 1797416701 })).toEqual({
      valid: false,
      reason: "timestamp",
    });
  });

  it("R13: timestamp 300 s in the future (now 1797416100) → valid", () => {
    expect(verifyWebhookSignature({ ...valid, nowSeconds: 1797416100 })).toEqual({ valid: true });
  });

  it("R13: timestamp 301 s in the future (now 1797416099) → invalid", () => {
    expect(verifyWebhookSignature({ ...valid, nowSeconds: 1797416099 })).toEqual({
      valid: false,
      reason: "timestamp",
    });
  });

  it("R13: body changed by one character after signing → invalid", () => {
    const tampered = BODY.replace('"sequence":1', '"sequence":2');
    expect(verifyWebhookSignature({ ...valid, rawBody: tampered })).toEqual({
      valid: false,
      reason: "signature",
    });
  });

  it("R13: the timestamp is part of what is signed — another timestamp with the same signature → invalid", () => {
    expect(
      verifyWebhookSignature({ ...valid, timestamp: "1797416401", nowSeconds: 1797416401 }),
    ).toEqual({ valid: false, reason: "signature" });
  });

  it("R13: signature made with another secret → invalid", () => {
    const signature = expectedSignature("another-fictional-secret", TIMESTAMP, BODY);
    expect(verifyWebhookSignature({ ...valid, signature })).toEqual({ valid: false, reason: "signature" });
  });

  it("R13: missing signature → invalid", () => {
    expect(verifyWebhookSignature({ ...valid, signature: null })).toEqual({ valid: false, reason: "missing" });
  });

  it("R13: missing timestamp → invalid", () => {
    expect(verifyWebhookSignature({ ...valid, timestamp: null })).toEqual({ valid: false, reason: "missing" });
  });

  it("R13: signature without the sha256= prefix → invalid", () => {
    const bare = valid.signature.slice("sha256=".length);
    expect(verifyWebhookSignature({ ...valid, signature: bare })).toEqual({ valid: false, reason: "signature" });
  });

  it("R13: uppercase hex is not the contract's lowercase hex → invalid", () => {
    const upper = `sha256=${valid.signature.slice("sha256=".length).toUpperCase()}`;
    expect(verifyWebhookSignature({ ...valid, signature: upper })).toEqual({ valid: false, reason: "signature" });
  });

  it("R13: a signature of the wrong length is rejected without throwing", () => {
    expect(verifyWebhookSignature({ ...valid, signature: "sha256=abc" })).toEqual({
      valid: false,
      reason: "signature",
    });
  });

  it("R13: a timestamp that is not digits only is rejected", () => {
    for (const timestamp of ["", "abc", "1797416400.5", "-1797416400", " 1797416400"]) {
      const signature = expectedSignature(SECRET, timestamp, BODY);
      expect(verifyWebhookSignature({ ...valid, timestamp, signature })).toEqual({
        valid: false,
        reason: "timestamp",
      });
    }
  });

  it("R13: an empty secret never validates (misconfiguration)", () => {
    const signature = expectedSignature("", TIMESTAMP, BODY);
    expect(verifyWebhookSignature({ ...valid, secret: "", signature })).toEqual({
      valid: false,
      reason: "missing",
    });
  });
});
