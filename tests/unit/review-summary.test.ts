// US20-7/US20-8: the review summary on a draft's pipeline card (lib/rules/review-summary.ts).
import { describe, expect, it } from "vitest";
import { summarizeReviews, type ReviewSummaryInput } from "@/lib/rules/review-summary";

const at = (day: number) => new Date(Date.UTC(2026, 11, day));

function review(overrides: Partial<ReviewSummaryInput>): ReviewSummaryInput {
  return { documentType: "cv", status: "in_review", currentStep: 1, totalSteps: 3, createdAt: at(1), ...overrides };
}

describe("US20-7 — one line per document type", () => {
  it("US20-7: no reviews → no lines, not ready to send", () => {
    expect(summarizeReviews([])).toEqual({ lines: [], readyToSend: false });
  });

  it("US20-7: a CV in review at step 2 of 3 → one line with the step", () => {
    expect(summarizeReviews([review({ currentStep: 2 })]).lines).toEqual([
      { documentType: "cv", status: "in_review", currentStep: 2, totalSteps: 3 },
    ]);
  });

  it("US20-7: two reviews of the same document → only the most recent", () => {
    const { lines } = summarizeReviews([
      review({ status: "approved", createdAt: at(1) }),
      review({ status: "changes_requested", createdAt: at(5) }),
    ]);
    expect(lines.map((l) => l.status)).toEqual(["changes_requested"]);
  });

  it("US20-7: a newer cancelled review is skipped, so the older approved one still shows", () => {
    const { lines } = summarizeReviews([
      review({ status: "approved", createdAt: at(1) }),
      review({ status: "cancelled", createdAt: at(5) }),
    ]);
    expect(lines.map((l) => l.status)).toEqual(["approved"]);
  });

  it("US20-7: only cancelled reviews → no lines", () => {
    expect(summarizeReviews([review({ status: "cancelled" })]).lines).toEqual([]);
  });

  it("US20-7: lines in a fixed order: CV, cover letter, portfolio", () => {
    const { lines } = summarizeReviews([
      review({ documentType: "portfolio" }),
      review({ documentType: "cover_letter" }),
      review({ documentType: "cv" }),
    ]);
    expect(lines.map((l) => l.documentType)).toEqual(["cv", "cover_letter", "portfolio"]);
  });
});

describe("US20-8 — Ready to send", () => {
  it("US20-8: one approved review and nothing active → ready", () => {
    expect(summarizeReviews([review({ status: "approved" })]).readyToSend).toBe(true);
  });

  it("US20-8: approved CV + cancelled cover letter → ready", () => {
    const summary = summarizeReviews([
      review({ status: "approved" }),
      review({ documentType: "cover_letter", status: "cancelled" }),
    ]);
    expect(summary.readyToSend).toBe(true);
  });

  it.each(["awaiting_upload", "in_review", "changes_requested"] as const)(
    "US20-8: approved CV + an active cover letter (%s) → not ready",
    (status) => {
      const summary = summarizeReviews([
        review({ status: "approved" }),
        review({ documentType: "cover_letter", status }),
      ]);
      expect(summary.readyToSend).toBe(false);
    },
  );

  it("US20-8: an older approved CV and a newer active CV → not ready", () => {
    const summary = summarizeReviews([
      review({ status: "approved", createdAt: at(1) }),
      review({ status: "awaiting_upload", createdAt: at(5) }),
    ]);
    expect(summary.readyToSend).toBe(false);
  });

  it("US20-8: only cancelled reviews → not ready", () => {
    expect(summarizeReviews([review({ status: "cancelled" }), review({ status: "cancelled", createdAt: at(3) })]).readyToSend).toBe(false);
  });

  it("US20-8: only active reviews → not ready", () => {
    expect(summarizeReviews([review({ status: "in_review" })]).readyToSend).toBe(false);
  });
});
