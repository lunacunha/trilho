// US19 + US18 end to end: Trilho requests a review from the fake Greenlight, the fake plays
// the reviewers and sends signed webhooks (R13) to Trilho's route handler, and Trilho ends
// with the approved review and its approved version. Never a real Greenlight.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/v1/webhooks/greenlight/route";
import { requestReview } from "@/lib/services/reviews";
import { startFakeGreenlight, type FakeGreenlight } from "../fakes/greenlight";
import { createCompany, createUser, getReviewRequest, getWebhookEvents, insertDraft, resetDatabase } from "./helpers";

const API_KEY = "test-only-greenlight-key-not-real";
const WEBHOOK_SECRET = "test-only-webhook-secret-not-real";

let fake: FakeGreenlight;
const savedSecret = process.env.GREENLIGHT_WEBHOOK_SECRET;

beforeEach(async () => {
  await resetDatabase();
  process.env.GREENLIGHT_WEBHOOK_SECRET = WEBHOOK_SECRET;
  fake = await startFakeGreenlight({
    apiKey: API_KEY,
    webhookSecret: WEBHOOK_SECRET,
    webhookUrl: "https://trilho.example.com/api/v1/webhooks/greenlight",
    // Delivered straight to the route handler: same code path as over HTTP
    deliver: (request) => POST(request),
  });
  process.env.GREENLIGHT_API_URL = fake.url;
  process.env.GREENLIGHT_API_KEY = API_KEY;
});

afterEach(async () => {
  await fake.close();
  delete process.env.GREENLIGHT_API_URL;
  delete process.env.GREENLIGHT_API_KEY;
  if (savedSecret === undefined) delete process.env.GREENLIGHT_WEBHOOK_SECRET;
  else process.env.GREENLIGHT_WEBHOOK_SECRET = savedSecret;
});

describe("US19 + US18 — request a review, then follow it by webhook", () => {
  it("US19-3/US18-2: request → new_version, step_changed, changes_requested, new_version, step_changed, approved → approved with version 2", async () => {
    const student = await createUser({ name: "Student A (fictional)" });
    const company = await createCompany("Fictional Douro Software");
    const draft = await insertDraft({ user: student, company, roleTitle: "Junior Developer" });

    const { id } = await requestReview(student, draft.id, "cover_letter");
    const { greenlightId } = await getReviewRequest(id);
    expect((await getReviewRequest(id)).status).toBe("awaiting_upload");

    const steps = [
      ["new_version", "in_review"],
      ["approve_step", "in_review"], // step 1 → 2 (step_changed)
      ["request_changes", "changes_requested"],
      ["new_version", "in_review"], // version 2, back at step 2
      ["approve_step", "in_review"], // step 2 → 3 (step_changed)
      ["approve_step", "approved"],
    ] as const;
    for (const [action, status] of steps) {
      const { status: httpStatus } = await fake.emit(greenlightId, action);
      expect(httpStatus).toBe(204);
      expect((await getReviewRequest(id)).status).toBe(status);
    }

    expect(await getReviewRequest(id)).toMatchObject({
      status: "approved",
      currentStep: 3,
      currentStepName: "Mentor review",
      totalSteps: 3,
      latestVersion: 2,
      approvedVersion: 2,
      lastSequence: 6,
    });
    const events = await getWebhookEvents(id);
    expect(events.map((e) => e.type).sort()).toEqual(
      ["approved", "changes_requested", "new_version", "new_version", "step_changed", "step_changed"].sort(),
    );
    expect(events.every((e) => e.applied)).toBe(true);
  });

  it("US18-1: a webhook signed with another secret is rejected and changes nothing", async () => {
    const student = await createUser();
    const company = await createCompany("Fictional Lumen Energy");
    const draft = await insertDraft({ user: student, company });
    const { id } = await requestReview(student, draft.id, "cv");

    process.env.GREENLIGHT_WEBHOOK_SECRET = "a-different-fictional-secret";
    const { status } = await fake.emit((await getReviewRequest(id)).greenlightId, "new_version");

    expect(status).toBe(401);
    expect((await getReviewRequest(id)).status).toBe("awaiting_upload");
  });
});
