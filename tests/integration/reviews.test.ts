// US18: applyWebhookEvent keeps a review request in sync with Greenlight (R14).
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db/client";
import * as s from "@/db/schema";
import { NotFoundError } from "@/lib/services/errors";
import { applyWebhookEvent } from "@/lib/services/reviews";
import type { GreenlightWebhookEvent } from "@/lib/validation";
import {
  createCompany,
  createUser,
  getReviewRequest,
  getWebhookEvents,
  insertDraft,
  insertReviewRequest,
  resetDatabase,
} from "./helpers";

let applicationId: string;
let review: typeof s.reviewRequest.$inferSelect;
let eventCounter = 0;

/** A step_changed event for `review`: step 1 → 2, with a fresh eventId. */
function event(overrides: Partial<GreenlightWebhookEvent> = {}): GreenlightWebhookEvent {
  eventCounter += 1;
  return {
    eventId: `evt_test_${eventCounter}`,
    type: "step_changed",
    sequence: 2,
    occurredAt: "2026-12-15T09:10:00Z",
    reviewRequestId: review.greenlightId,
    externalApplicationId: applicationId,
    data: {
      status: "in_review",
      currentStep: 2,
      currentStepName: "Career Service review",
      totalSteps: 3,
      version: 1,
    },
    ...overrides,
  };
}

/** The review fields R14 may change, to compare "nothing changed". */
function state(row: typeof s.reviewRequest.$inferSelect) {
  const { status, currentStep, currentStepName, totalSteps, latestVersion, approvedVersion, lastSequence } = row;
  return { status, currentStep, currentStepName, totalSteps, latestVersion, approvedVersion, lastSequence };
}

beforeEach(async () => {
  await resetDatabase();
  const student = await createUser();
  const company = await createCompany("Fictional Lumen Energy");
  applicationId = (await insertDraft({ user: student, company })).id;
  // in_review, step 1 of 3, version 1, last applied sequence 1
  review = await insertReviewRequest(applicationId);
});

describe("US18-2 — Apply an event", () => {
  it("US18-2: step_changed with sequence 2 updates the review and stores last sequence 2", async () => {
    const e = event();
    expect(await applyWebhookEvent(e)).toEqual({ outcome: "applied" });

    expect(state(await getReviewRequest(review.id))).toEqual({
      status: "in_review",
      currentStep: 2,
      currentStepName: "Career Service review",
      totalSteps: 3,
      latestVersion: 1,
      approvedVersion: null,
      lastSequence: 2,
    });
    const events = await getWebhookEvents(review.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ eventId: e.eventId, type: "step_changed", sequence: 2, applied: true });
  });

  it("US18-2: changes_requested, new_version and approved in order end approved with the approved version", async () => {
    await applyWebhookEvent(event({ sequence: 2 }));
    await applyWebhookEvent(event({ type: "changes_requested", sequence: 3, data: {
      status: "changes_requested", currentStep: 2, currentStepName: "Career Service review", totalSteps: 3, version: 1,
    } }));
    expect((await getReviewRequest(review.id)).status).toBe("changes_requested");
    await applyWebhookEvent(event({ type: "new_version", sequence: 4, data: {
      status: "in_review", currentStep: 2, currentStepName: "Career Service review", totalSteps: 3, version: 2,
    } }));
    await applyWebhookEvent(event({ type: "approved", sequence: 5, data: {
      status: "approved", currentStep: 3, currentStepName: "Mentor review", totalSteps: 3, version: 2,
    } }));

    expect(state(await getReviewRequest(review.id))).toEqual({
      status: "approved",
      currentStep: 3,
      currentStepName: "Mentor review",
      totalSteps: 3,
      latestVersion: 2,
      approvedVersion: 2,
      lastSequence: 5,
    });
  });

  it("US18-2: updated_at moves forward when an event is applied", async () => {
    const before = (await getReviewRequest(review.id)).updatedAt;
    await applyWebhookEvent(event());
    expect((await getReviewRequest(review.id)).updatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
  });
});

describe("US18-3 — Duplicate event", () => {
  it("US18-3: the same eventId twice → duplicate, applied once, one event row", async () => {
    const e = event();
    await applyWebhookEvent(e);
    const afterFirst = state(await getReviewRequest(review.id));

    // A retry with the same eventId, even with a newer sequence, changes nothing
    expect(await applyWebhookEvent({ ...e, sequence: 9 })).toEqual({ outcome: "duplicate" });
    expect(state(await getReviewRequest(review.id))).toEqual(afterFirst);
    expect(await getWebhookEvents(review.id)).toHaveLength(1);
  });

  it("US18-3: concurrent deliveries of the same event are applied once", async () => {
    const e = event();
    const results = await Promise.all([applyWebhookEvent(e), applyWebhookEvent(e)]);
    expect(results.map((r) => r.outcome).sort()).toEqual(["applied", "duplicate"]);
    expect(await getWebhookEvents(review.id)).toHaveLength(1);
    expect((await getReviewRequest(review.id)).lastSequence).toBe(2);
  });
});

describe("US18-4 — Late or out-of-order event", () => {
  it("US18-4 (R14): sequence 3 then a late sequence 2 → the late one is ignored", async () => {
    await applyWebhookEvent(event({ sequence: 3, data: {
      status: "changes_requested", currentStep: 2, currentStepName: "Career Service review", totalSteps: 3, version: 1,
    } }));
    const after3 = state(await getReviewRequest(review.id));

    expect(await applyWebhookEvent(event({ sequence: 2 }))).toEqual({ outcome: "ignored", reason: "old_sequence" });
    expect(state(await getReviewRequest(review.id))).toEqual(after3);
  });

  it("US18-4 (R14): a sequence equal to the last applied one is ignored and recorded as not applied", async () => {
    const e = event({ sequence: 1 });
    expect(await applyWebhookEvent(e)).toEqual({ outcome: "ignored", reason: "old_sequence" });
    expect(state(await getReviewRequest(review.id))).toEqual(state(review));
    const [row] = await getWebhookEvents(review.id);
    expect(row).toMatchObject({ eventId: e.eventId, applied: false });
  });
});

describe("US18-5 — Terminal status", () => {
  for (const status of ["approved", "cancelled"] as const) {
    it(`US18-5 (R14): a review in ${status} never changes`, async () => {
      const terminal = await insertReviewRequest(applicationId, {
        documentType: "cover_letter",
        status,
        approvedVersion: status === "approved" ? 1 : null,
        lastSequence: 4,
      });
      const e = event({ reviewRequestId: terminal.greenlightId, sequence: 5 });
      expect(await applyWebhookEvent(e)).toEqual({ outcome: "ignored", reason: "terminal" });
      expect(state(await getReviewRequest(terminal.id))).toEqual(state(terminal));
    });
  }
});

describe("US18-6 — New event types and statuses", () => {
  it("US18-6 (R14): an unknown type changes nothing and is stored as not applied", async () => {
    const e = event({ type: "comment_added", sequence: 3 });
    expect(await applyWebhookEvent(e)).toEqual({ outcome: "ignored", reason: "unknown_type" });
    expect(state(await getReviewRequest(review.id))).toEqual(state(review));
    expect((await getWebhookEvents(review.id))[0]).toMatchObject({ type: "comment_added", applied: false });
  });

  it("US18-6 (R14): a known type with an unknown status changes nothing", async () => {
    const e = event({ data: { ...event().data, status: "on_hold" } });
    expect(await applyWebhookEvent(e)).toEqual({ outcome: "ignored", reason: "unknown_status" });
    expect(state(await getReviewRequest(review.id))).toEqual(state(review));
  });
});

describe("US18-7 — Unknown review or application", () => {
  it("US18-7: an unknown reviewRequestId → Not found, nothing stored", async () => {
    await expect(applyWebhookEvent(event({ reviewRequestId: "rr_unknown" }))).rejects.toThrow(NotFoundError);
    expect(await getWebhookEvents()).toHaveLength(0);
  });

  it("US18-7: externalApplicationId of another application → Not found, nothing changes", async () => {
    const other = await createUser();
    const company = await createCompany("Fictional Northwind");
    const otherApp = await insertDraft({ user: other, company });

    await expect(applyWebhookEvent(event({ externalApplicationId: otherApp.id }))).rejects.toThrow(NotFoundError);
    expect(state(await getReviewRequest(review.id))).toEqual(state(review));
    expect(await getWebhookEvents()).toHaveLength(0);
  });

  it("US18-7: an externalApplicationId that is not a UUID → Not found (no database error)", async () => {
    await expect(applyWebhookEvent(event({ externalApplicationId: "not-a-uuid" }))).rejects.toThrow(NotFoundError);
  });
});

describe("US18 — data rules", () => {
  it("US18: at most one active review per application and document type", async () => {
    // `review` is an active CV review
    await expect(insertReviewRequest(applicationId, { documentType: "cv", status: "awaiting_upload" })).rejects.toThrow();
    // Another document type is allowed
    await insertReviewRequest(applicationId, { documentType: "cover_letter" });
  });

  it("US18: a new CV review is allowed once the previous one is approved or cancelled", async () => {
    await db.update(s.reviewRequest).set({ status: "approved", approvedVersion: 1 }).where(eq(s.reviewRequest.id, review.id));
    await insertReviewRequest(applicationId, { documentType: "cv", status: "awaiting_upload" });
    const cancelled = await insertReviewRequest(applicationId, { documentType: "portfolio", status: "cancelled" });
    await insertReviewRequest(applicationId, { documentType: "portfolio" });
    expect(cancelled.status).toBe("cancelled");
  });

  it("US18-7: deleting the application deletes its reviews and their webhook events", async () => {
    await applyWebhookEvent(event());
    await db.delete(s.application).where(eq(s.application.id, applicationId));
    expect(await getReviewRequest(review.id)).toBeUndefined();
    expect(await getWebhookEvents()).toHaveLength(0);
  });
});
