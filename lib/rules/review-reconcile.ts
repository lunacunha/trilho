// R15 — Reconciliation (contract-notes.md "Reconciliation with GET", US19-7).
// Pure: decides whether the state read with `GET /review-requests/{id}` changes the stored
// review. Same ordering guarantees as R14: only a newer `sequence`, never a terminal review.
import type { ReviewStatus } from "../../db/schema.ts";
import { REVIEW_STATUSES, TERMINAL_REVIEW_STATUSES, type ReviewStateInput, type ReviewUpdate } from "./review-event.ts";

/** The parts of a Greenlight `ReviewRequest` R15 needs. `status` may be a value Trilho does not know yet. */
export type RemoteReviewState = {
  status: string;
  currentStep: number | null;
  currentStepName: string | null;
  totalSteps: number;
  latestVersion: number | null;
  approvedVersion: number | null;
  sequence: number;
};

export type ReconcileIgnoreReason = "old_sequence" | "terminal" | "unknown_status";

export type ReconcileDecision = { kind: "apply"; update: ReviewUpdate } | { kind: "ignore"; reason: ReconcileIgnoreReason };

const isKnownStatus = (status: string): status is ReviewStatus => (REVIEW_STATUSES as readonly string[]).includes(status);
const isTerminal = (status: ReviewStatus) => (TERMINAL_REVIEW_STATUSES as readonly string[]).includes(status);

/**
 * R15: apply the GET result only if its sequence is greater than the last applied one, the
 * stored review is not terminal, and its status is known. Then the review takes that state
 * and its last applied sequence becomes the result's sequence.
 */
export function decideReconciliation(remote: RemoteReviewState, review: ReviewStateInput): ReconcileDecision {
  if (remote.sequence <= review.lastSequence) return { kind: "ignore", reason: "old_sequence" };
  if (isTerminal(review.status)) return { kind: "ignore", reason: "terminal" };
  if (!isKnownStatus(remote.status)) return { kind: "ignore", reason: "unknown_status" };

  return {
    kind: "apply",
    update: {
      status: remote.status,
      currentStep: remote.currentStep,
      currentStepName: remote.currentStepName,
      totalSteps: remote.totalSteps,
      latestVersion: remote.latestVersion,
      // Contract: set only when the status is approved
      approvedVersion: remote.status === "approved" ? remote.approvedVersion : null,
      lastSequence: remote.sequence,
    },
  };
}
