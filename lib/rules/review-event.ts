// R14 — Webhook event application (Greenlight contract, contract-notes.md "Duplicates and ordering").
// Pure: decides whether an event changes a review request and what the new state is.
// Duplicate eventIds are caught before this rule, by the webhook_event primary key.
import type { ReviewStatus } from "../../db/schema.ts";

export const REVIEW_EVENT_TYPES = [
  "step_changed",
  "changes_requested",
  "new_version",
  "approved",
  "cancelled",
] as const;

export const REVIEW_STATUSES = [
  "awaiting_upload",
  "in_review",
  "changes_requested",
  "approved",
  "cancelled",
] as const satisfies readonly ReviewStatus[];

/** A review request never leaves these statuses. */
export const TERMINAL_REVIEW_STATUSES = ["approved", "cancelled"] as const satisfies readonly ReviewStatus[];

/** The parts of a webhook event R14 needs. `type` and `status` may be values Trilho does not know yet. */
export type ReviewEventInput = {
  type: string;
  sequence: number;
  data: {
    status: string;
    currentStep: number | null;
    currentStepName: string | null;
    totalSteps: number;
    version: number | null;
  };
};

export type ReviewStateInput = { status: ReviewStatus; lastSequence: number };

export type ReviewUpdate = {
  status: ReviewStatus;
  currentStep: number | null;
  currentStepName: string | null;
  totalSteps: number;
  latestVersion: number | null;
  approvedVersion: number | null;
  lastSequence: number;
};

export type ReviewEventIgnoreReason = "old_sequence" | "terminal" | "unknown_type" | "unknown_status";

export type ReviewEventDecision =
  | { kind: "apply"; update: ReviewUpdate }
  | { kind: "ignore"; reason: ReviewEventIgnoreReason };

const isKnownType = (type: string) => (REVIEW_EVENT_TYPES as readonly string[]).includes(type);
const isKnownStatus = (status: string): status is ReviewStatus => (REVIEW_STATUSES as readonly string[]).includes(status);
const isTerminal = (status: ReviewStatus) => (TERMINAL_REVIEW_STATUSES as readonly string[]).includes(status);

/**
 * R14: apply only a known event, with a known status, whose sequence is greater than the
 * last applied one, to a review that is not terminal. `data` is the state right after the
 * event; `occurredAt` is never used for ordering.
 */
export function decideReviewEvent(event: ReviewEventInput, review: ReviewStateInput): ReviewEventDecision {
  if (event.sequence <= review.lastSequence) return { kind: "ignore", reason: "old_sequence" };
  if (isTerminal(review.status)) return { kind: "ignore", reason: "terminal" };
  if (!isKnownType(event.type)) return { kind: "ignore", reason: "unknown_type" };
  const { status, currentStep, currentStepName, totalSteps, version } = event.data;
  if (!isKnownStatus(status)) return { kind: "ignore", reason: "unknown_status" };

  return {
    kind: "apply",
    update: {
      status,
      currentStep,
      currentStepName,
      totalSteps,
      latestVersion: version,
      // Contract: set only when the status is approved; then data.version is the approved version
      approvedVersion: status === "approved" ? version : null,
      lastSequence: event.sequence,
    },
  };
}
