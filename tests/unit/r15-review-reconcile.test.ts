import { describe, expect, it } from "vitest";
import { decideReconciliation, type RemoteReviewState } from "@/lib/rules/review-reconcile";

const changesRequested: RemoteReviewState = {
  status: "changes_requested",
  currentStep: 2,
  currentStepName: "Career Service review",
  totalSteps: 3,
  latestVersion: 1,
  approvedVersion: null,
  sequence: 3,
};

describe("R15 — Reconciliation", () => {
  it("R15: last applied 2, GET sequence 3 changes_requested → applied, last applied becomes 3", () => {
    expect(decideReconciliation(changesRequested, { status: "in_review", lastSequence: 2 })).toEqual({
      kind: "apply",
      update: {
        status: "changes_requested",
        currentStep: 2,
        currentStepName: "Career Service review",
        totalSteps: 3,
        latestVersion: 1,
        approvedVersion: null,
        lastSequence: 3,
      },
    });
  });

  it("R15: last applied 3, GET sequence 3 (equal) → ignored", () => {
    expect(decideReconciliation(changesRequested, { status: "in_review", lastSequence: 3 })).toEqual({
      kind: "ignore",
      reason: "old_sequence",
    });
  });

  it("R15: last applied 3, GET sequence 2 (lower) → ignored", () => {
    expect(
      decideReconciliation({ ...changesRequested, sequence: 2 }, { status: "changes_requested", lastSequence: 3 }),
    ).toEqual({ kind: "ignore", reason: "old_sequence" });
  });

  it("R15: review cancelled (last applied 2), GET sequence 4 in_review → ignored, still cancelled", () => {
    expect(
      decideReconciliation({ ...changesRequested, status: "in_review", sequence: 4 }, { status: "cancelled", lastSequence: 2 }),
    ).toEqual({ kind: "ignore", reason: "terminal" });
  });

  it("R15: review approved, any newer GET result → ignored", () => {
    expect(
      decideReconciliation({ ...changesRequested, status: "cancelled", sequence: 9 }, { status: "approved", lastSequence: 6 }),
    ).toEqual({ kind: "ignore", reason: "terminal" });
  });

  it("R15: last applied 1, GET sequence 2 with unknown status on_hold → ignored", () => {
    expect(
      decideReconciliation({ ...changesRequested, status: "on_hold", sequence: 2 }, { status: "in_review", lastSequence: 1 }),
    ).toEqual({ kind: "ignore", reason: "unknown_status" });
  });

  it("R15: approved result keeps Greenlight's approved version", () => {
    const decision = decideReconciliation(
      { status: "approved", currentStep: 3, currentStepName: "Mentor review", totalSteps: 3, latestVersion: 2, approvedVersion: 2, sequence: 6 },
      { status: "in_review", lastSequence: 4 },
    );
    expect(decision).toMatchObject({ kind: "apply", update: { status: "approved", approvedVersion: 2, latestVersion: 2, lastSequence: 6 } });
  });

  it("R15: a non-approved result never carries an approved version", () => {
    const decision = decideReconciliation({ ...changesRequested, approvedVersion: 1 }, { status: "in_review", lastSequence: 2 });
    expect(decision).toMatchObject({ kind: "apply", update: { approvedVersion: null } });
  });

  it("R15: awaiting_upload with sequence 0 never overwrites a fresh review (0 is not greater than 0)", () => {
    expect(
      decideReconciliation(
        { status: "awaiting_upload", currentStep: null, currentStepName: null, totalSteps: 3, latestVersion: null, approvedVersion: null, sequence: 0 },
        { status: "awaiting_upload", lastSequence: 0 },
      ),
    ).toEqual({ kind: "ignore", reason: "old_sequence" });
  });
});
