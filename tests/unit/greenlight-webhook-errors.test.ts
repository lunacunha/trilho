// US18-7: unexpected failures in the webhook route → 500 problem+json (Greenlight retries),
// with nothing secret in the logs. The service is replaced here: no database needed.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/services/reviews", () => ({
  applyWebhookEvent: vi.fn(async () => {
    throw new Error("connection terminated unexpectedly");
  }),
}));

const { POST } = await import("@/app/api/v1/webhooks/greenlight/route");

const SECRET = "test-only-webhook-secret-not-real";
const RAW = JSON.stringify({
  eventId: "evt_0001",
  type: "new_version",
  sequence: 1,
  occurredAt: "2026-12-14T10:30:00Z",
  reviewRequestId: "rr_7d1e0c94",
  externalApplicationId: "3f6c2a1e-8b4d-4c3a-9e2f-1a7b5d9c0e41",
  data: { status: "in_review", currentStep: 1, currentStepName: "Peer review", totalSteps: 3, version: 1 },
});

function signedRequest(): { request: Request; signature: string } {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `sha256=${createHmac("sha256", SECRET).update(`${timestamp}.${RAW}`).digest("hex")}`;
  const request = new Request("https://trilho.example.com/api/v1/webhooks/greenlight", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Greenlight-Timestamp": timestamp, "X-Greenlight-Signature": signature },
    body: RAW,
  });
  return { request, signature };
}

/** Everything written to the console during the test, as one string. */
function logged(...spies: ReturnType<typeof vi.spyOn>[]): string {
  return spies.flatMap((spy) => spy.mock.calls.flat()).map((v) => (v instanceof Error ? v.message : String(v))).join("\n");
}

describe("US18-7 — 500 unexpected failure", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let previousSecret: string | undefined;

  beforeEach(() => {
    previousSecret = process.env.GREENLIGHT_WEBHOOK_SECRET;
    process.env.GREENLIGHT_WEBHOOK_SECRET = SECRET;
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    if (previousSecret === undefined) delete process.env.GREENLIGHT_WEBHOOK_SECRET;
    else process.env.GREENLIGHT_WEBHOOK_SECRET = previousSecret;
    vi.restoreAllMocks();
  });

  it("US18-7: the service throws → 500 problem+json, logged without secret, signature or body", async () => {
    const { request, signature } = signedRequest();
    const response = await POST(request);

    expect(response.status).toBe(500);
    expect(response.headers.get("Content-Type")).toBe("application/problem+json");
    expect(await response.json()).toEqual({
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "The event could not be processed. Retry later.",
    });
    const logs = logged(errorSpy, warnSpy);
    expect(logs).toContain("evt_0001");
    expect(logs).not.toContain(SECRET);
    expect(logs).not.toContain(signature.slice("sha256=".length));
    expect(logs).not.toContain("Peer review");
  });

  it("US18-7: GREENLIGHT_WEBHOOK_SECRET not set → 500 (configuration error, Greenlight retries)", async () => {
    const { request } = signedRequest();
    delete process.env.GREENLIGHT_WEBHOOK_SECRET;
    const response = await POST(request);
    expect(response.status).toBe(500);
    expect(response.headers.get("Content-Type")).toBe("application/problem+json");
  });
});
