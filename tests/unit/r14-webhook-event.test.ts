import { describe, expect, it } from "vitest";
import { decideReviewEvent, type ReviewEventInput } from "@/lib/rules/review-event";

const stepChanged: ReviewEventInput = {
  type: "step_changed",
  sequence: 3,
  data: {
    status: "in_review",
    currentStep: 2,
    currentStepName: "Career Service review",
    totalSteps: 3,
    version: 1,
  },
};

describe("R14 — Webhook event application", () => {
  it("R14: last applied 2, event sequence 3 → applied, last applied becomes 3", () => {
    expect(decideReviewEvent(stepChanged, { status: "in_review", lastSequence: 2 })).toEqual({
      kind: "apply",
      update: {
        status: "in_review",
        currentStep: 2,
        currentStepName: "Career Service review",
        totalSteps: 3,
        latestVersion: 1,
        approvedVersion: null,
        lastSequence: 3,
      },
    });
  });

  it("R14: last applied 2, event sequence 2 (equal) → ignored", () => {
    expect(decideReviewEvent({ ...stepChanged, sequence: 2 }, { status: "in_review", lastSequence: 2 })).toEqual({
      kind: "ignore",
      reason: "old_sequence",
    });
  });

  it("R14: last applied 2, event sequence 1 (lower) → ignored", () => {
    expect(decideReviewEvent({ ...stepChanged, sequence: 1 }, { status: "in_review", lastSequence: 2 })).toEqual({
      kind: "ignore",
      reason: "old_sequence",
    });
  });

  it("R14: review approved (last applied 6); a cancelled event with sequence 7 → ignored", () => {
    const cancelled: ReviewEventInput = {
      type: "cancelled",
      sequence: 7,
      data: { status: "cancelled", currentStep: 3, currentStepName: "Mentor review", totalSteps: 3, version: 2 },
    };
    expect(decideReviewEvent(cancelled, { status: "approved", lastSequence: 6 })).toEqual({
      kind: "ignore",
      reason: "terminal",
    });
  });

  it("R14: review cancelled; a new_version event with a higher sequence → ignored", () => {
    const newVersion: ReviewEventInput = {
      type: "new_version",
      sequence: 3,
      data: { status: "in_review", currentStep: 1, currentStepName: "Peer review", totalSteps: 3, version: 1 },
    };
    expect(decideReviewEvent(newVersion, { status: "cancelled", lastSequence: 2 })).toEqual({
      kind: "ignore",
      reason: "terminal",
    });
  });

  it("R14: event type comment_added, sequence 3, last applied 2 → ignored", () => {
    expect(
      decideReviewEvent({ ...stepChanged, type: "comment_added" }, { status: "in_review", lastSequence: 2 }),
    ).toEqual({ kind: "ignore", reason: "unknown_type" });
  });

  it("R14: event type step_changed with data.status on_hold (unknown) → ignored", () => {
    const onHold = { ...stepChanged, data: { ...stepChanged.data, status: "on_hold" } };
    expect(decideReviewEvent(onHold, { status: "in_review", lastSequence: 2 })).toEqual({
      kind: "ignore",
      reason: "unknown_status",
    });
  });

  it("R14: approved event → approved version = data.version (contract example: version 2)", () => {
    const approved: ReviewEventInput = {
      type: "approved",
      sequence: 6,
      data: { status: "approved", currentStep: 3, currentStepName: "Mentor review", totalSteps: 3, version: 2 },
    };
    expect(decideReviewEvent(approved, { status: "in_review", lastSequence: 5 })).toEqual({
      kind: "apply",
      update: {
        status: "approved",
        currentStep: 3,
        currentStepName: "Mentor review",
        totalSteps: 3,
        latestVersion: 2,
        approvedVersion: 2,
        lastSequence: 6,
      },
    });
  });

  it("R14: first event on a new review (last applied 0, awaiting_upload) → applied", () => {
    const first: ReviewEventInput = {
      type: "new_version",
      sequence: 1,
      data: { status: "in_review", currentStep: 1, currentStepName: "Peer review", totalSteps: 3, version: 1 },
    };
    const decision = decideReviewEvent(first, { status: "awaiting_upload", lastSequence: 0 });
    expect(decision.kind).toBe("apply");
  });

  it("R14: a cancelled event before any upload keeps step and version null", () => {
    const cancelled: ReviewEventInput = {
      type: "cancelled",
      sequence: 1,
      data: { status: "cancelled", currentStep: null, currentStepName: null, totalSteps: 3, version: null },
    };
    expect(decideReviewEvent(cancelled, { status: "awaiting_upload", lastSequence: 0 })).toEqual({
      kind: "apply",
      update: {
        status: "cancelled",
        currentStep: null,
        currentStepName: null,
        totalSteps: 3,
        latestVersion: null,
        approvedVersion: null,
        lastSequence: 1,
      },
    });
  });

  it("R14: ordering uses sequence only — a skipped sequence (2 → 5) is still applied", () => {
    expect(decideReviewEvent({ ...stepChanged, sequence: 5 }, { status: "in_review", lastSequence: 2 }).kind).toBe(
      "apply",
    );
  });
});
