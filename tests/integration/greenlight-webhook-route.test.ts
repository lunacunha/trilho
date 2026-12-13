// US18: POST /api/v1/webhooks/greenlight, end to end through the route handler, the
// service and the test database. Requests are signed here with a fictional secret.
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/v1/webhooks/greenlight/route";
import type * as s from "@/db/schema";
import {
  createCompany,
  createUser,
  getReviewRequest,
  getWebhookEvents,
  insertDraft,
  insertReviewRequest,
  resetDatabase,
} from "./helpers";

const SECRET = "test-only-webhook-secret-not-real";
const URL = "https://trilho.example.com/api/v1/webhooks/greenlight";

let previousSecret: string | undefined;
beforeAll(() => {
  previousSecret = process.env.GREENLIGHT_WEBHOOK_SECRET;
  process.env.GREENLIGHT_WEBHOOK_SECRET = SECRET;
});
afterAll(() => {
  if (previousSecret === undefined) delete process.env.GREENLIGHT_WEBHOOK_SECRET;
  else process.env.GREENLIGHT_WEBHOOK_SECRET = previousSecret;
});

let applicationId: string;
let review: typeof s.reviewRequest.$inferSelect;
let eventCounter = 0;

beforeEach(async () => {
  await resetDatabase();
  const student = await createUser();
  const company = await createCompany("Fictional Lumen Energy");
  applicationId = (await insertDraft({ user: student, company })).id;
  review = await insertReviewRequest(applicationId); // in_review, step 1, last sequence 1
});

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  eventCounter += 1;
  return {
    eventId: `evt_route_${eventCounter}`,
    type: "step_changed",
    sequence: 2,
    occurredAt: "2026-12-15T09:10:00Z",
    reviewRequestId: review.greenlightId,
    externalApplicationId: applicationId,
    data: { status: "in_review", currentStep: 2, currentStepName: "Career Service review", totalSteps: 3, version: 1 },
    ...overrides,
  };
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

function sign(rawBody: string, timestamp: string, secret = SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`;
}

/** Sends a raw body; signs it unless a signature is given. */
function send(
  rawBody: string,
  opts: { timestamp?: string; signature?: string | null; signedBody?: string } = {},
): Promise<Response> {
  const timestamp = opts.timestamp ?? String(nowSeconds());
  const signature = opts.signature === undefined ? sign(opts.signedBody ?? rawBody, timestamp) : opts.signature;
  const headers: Record<string, string> = { "Content-Type": "application/json", "X-Greenlight-Timestamp": timestamp };
  if (signature !== null) headers["X-Greenlight-Signature"] = signature;
  return POST(new Request(URL, { method: "POST", headers, body: rawBody }));
}

const sendJson = (value: unknown, opts?: Parameters<typeof send>[1]) => send(JSON.stringify(value), opts);

async function expectProblem(response: Response, status: number, title: string): Promise<void> {
  expect(response.status).toBe(status);
  expect(response.headers.get("Content-Type")).toBe("application/problem+json");
  const problem = await response.json();
  expect(problem).toMatchObject({ type: "about:blank", title, status });
  expect(typeof problem.detail).toBe("string");
  // Never echo secrets back
  expect(JSON.stringify(problem)).not.toContain(SECRET);
}

async function expectUnchanged(): Promise<void> {
  const row = await getReviewRequest(review.id);
  expect(row.lastSequence).toBe(1);
  expect(row.currentStep).toBe(1);
}

describe("US18-2 — 204 applied", () => {
  it("US18-2: a signed step_changed event → 204 with no body, review updated", async () => {
    const response = await sendJson(body());
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    const row = await getReviewRequest(review.id);
    expect(row).toMatchObject({ status: "in_review", currentStep: 2, currentStepName: "Career Service review", lastSequence: 2 });
  });
});

describe("US18-1 — 401 signed events only", () => {
  it("US18-1: missing signature → 401", async () => {
    await expectProblem(await sendJson(body(), { signature: null }), 401, "Unauthorized");
    await expectUnchanged();
  });

  it("US18-1: missing timestamp → 401", async () => {
    const raw = JSON.stringify(body());
    const response = await POST(
      new Request(URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Greenlight-Signature": sign(raw, String(nowSeconds())) },
        body: raw,
      }),
    );
    await expectProblem(response, 401, "Unauthorized");
    await expectUnchanged();
  });

  it("US18-1: tampered body (signed one sequence, sent another) → 401", async () => {
    const original = JSON.stringify(body());
    const tampered = original.replace('"sequence":2', '"sequence":3');
    await expectProblem(await send(tampered, { signedBody: original }), 401, "Unauthorized");
    await expectUnchanged();
  });

  it("US18-1: signed with another secret → 401", async () => {
    const raw = JSON.stringify(body());
    const timestamp = String(nowSeconds());
    await expectProblem(await send(raw, { timestamp, signature: sign(raw, timestamp, "wrong-fictional-secret") }), 401, "Unauthorized");
  });

  it("US18-1: timestamp 6 minutes old → 401", async () => {
    await expectProblem(await sendJson(body(), { timestamp: String(nowSeconds() - 360) }), 401, "Unauthorized");
    await expectUnchanged();
  });

  it("US18-1: timestamp 6 minutes in the future → 401", async () => {
    await expectProblem(await sendJson(body(), { timestamp: String(nowSeconds() + 360) }), 401, "Unauthorized");
    await expectUnchanged();
  });

  it("US18-1: timestamp 4 minutes old → accepted (inside the window)", async () => {
    expect((await sendJson(body(), { timestamp: String(nowSeconds() - 240) })).status).toBe(204);
  });

  it("US18-1: the signature is checked before the body — unsigned invalid JSON → 401, not 400", async () => {
    await expectProblem(await send("{not json", { signature: null }), 401, "Unauthorized");
  });
});

describe("US18-7 — 400 invalid body", () => {
  it("US18-7: signed body that is not JSON → 400", async () => {
    await expectProblem(await send("{not json"), 400, "Bad Request");
  });

  it("US18-7: signed JSON that does not match WebhookEvent → 400", async () => {
    await expectProblem(await sendJson(body({ sequence: 0 })), 400, "Bad Request");
    await expectProblem(await sendJson({ eventId: "evt_x" }), 400, "Bad Request");
    await expectProblem(await sendJson([1, 2]), 400, "Bad Request");
    await expectUnchanged();
  });
});

describe("US18-7 — 404 unknown review or application", () => {
  it("US18-7: unknown reviewRequestId → 404", async () => {
    await expectProblem(await sendJson(body({ reviewRequestId: "rr_unknown" })), 404, "Not Found");
    expect(await getWebhookEvents()).toHaveLength(0);
  });

  it("US18-7: externalApplicationId that does not belong to the review → 404", async () => {
    await expectProblem(
      await sendJson(body({ externalApplicationId: "8a0d4e7b-2c61-4f0e-b3d5-6e9f1c2a7b38" })),
      404,
      "Not Found",
    );
    await expectUnchanged();
  });
});

describe("US18-3/4/5/6 — 204 without change", () => {
  it("US18-3: duplicate eventId → 204 both times, applied once", async () => {
    const event = body();
    expect((await sendJson(event)).status).toBe(204);
    expect((await sendJson({ ...event, sequence: 7 })).status).toBe(204);
    expect((await getReviewRequest(review.id)).lastSequence).toBe(2);
    expect(await getWebhookEvents(review.id)).toHaveLength(1);
  });

  it("US18-4: out-of-order sequence (3 arrives, then 2) → 204, the late one changes nothing", async () => {
    const third = body({
      type: "changes_requested",
      sequence: 3,
      data: { status: "changes_requested", currentStep: 2, currentStepName: "Career Service review", totalSteps: 3, version: 1 },
    });
    expect((await sendJson(third)).status).toBe(204);
    expect((await sendJson(body({ sequence: 2 }))).status).toBe(204);
    const row = await getReviewRequest(review.id);
    expect(row).toMatchObject({ status: "changes_requested", lastSequence: 3 });
  });

  it("US18-5: terminal status (approved) → 204, nothing changes", async () => {
    const approved = await insertReviewRequest(applicationId, {
      documentType: "cover_letter",
      status: "approved",
      currentStep: 3,
      approvedVersion: 2,
      latestVersion: 2,
      lastSequence: 6,
    });
    const cancel = body({
      type: "cancelled",
      sequence: 7,
      reviewRequestId: approved.greenlightId,
      data: { status: "cancelled", currentStep: 3, currentStepName: "Mentor review", totalSteps: 3, version: 2 },
    });
    expect((await sendJson(cancel)).status).toBe(204);
    expect(await getReviewRequest(approved.id)).toMatchObject({ status: "approved", approvedVersion: 2, lastSequence: 6 });
  });

  it("US18-6: unknown event type → 204, nothing changes", async () => {
    expect((await sendJson(body({ type: "comment_added", sequence: 3 }))).status).toBe(204);
    await expectUnchanged();
  });

  it("US18-6: known type with an unknown status → 204, nothing changes", async () => {
    const event = body();
    const onHold = { ...event, data: { ...(event.data as object), status: "on_hold" } };
    expect((await sendJson(onHold)).status).toBe(204);
    await expectUnchanged();
  });
});
