// US20-7/US20-8 — Review summary of a draft on the pipeline card.
// Pure: no database and no clock. Given every review of one application, it picks what the
// card shows and whether the draft is "Ready to send".
import type { ReviewDocumentType, ReviewStatus } from "../../db/schema.ts";
import { TERMINAL_REVIEW_STATUSES } from "./review-event.ts";

export type ReviewSummaryInput = {
  documentType: ReviewDocumentType;
  status: ReviewStatus;
  currentStep: number | null;
  totalSteps: number;
  /** Only used to order the reviews of one document type: the newest wins. */
  createdAt: Date;
};

export type ReviewSummaryLine = {
  documentType: ReviewDocumentType;
  status: ReviewStatus;
  currentStep: number | null;
  totalSteps: number;
};

export type ReviewSummary = { lines: ReviewSummaryLine[]; readyToSend: boolean };

/** Order of the lines on the card. */
const DOCUMENT_ORDER: readonly ReviewDocumentType[] = ["cv", "cover_letter", "portfolio"];

const isActive = (status: ReviewStatus) => !(TERMINAL_REVIEW_STATUSES as readonly string[]).includes(status);

/**
 * US20-7: one line per document type, with its most recent review that is not cancelled
 * (a cancelled review is skipped, so an older approved one still shows).
 * US20-8: ready to send when at least one review is approved and none is active
 * (awaiting upload, in review or changes requested).
 */
export function summarizeReviews(reviews: readonly ReviewSummaryInput[]): ReviewSummary {
  const latest = new Map<ReviewDocumentType, ReviewSummaryInput>();
  for (const review of reviews) {
    if (review.status === "cancelled") continue;
    const current = latest.get(review.documentType);
    if (!current || review.createdAt.getTime() > current.createdAt.getTime()) latest.set(review.documentType, review);
  }

  const lines: ReviewSummaryLine[] = [];
  for (const documentType of DOCUMENT_ORDER) {
    const review = latest.get(documentType);
    if (review) {
      lines.push({
        documentType,
        status: review.status,
        currentStep: review.currentStep,
        totalSteps: review.totalSteps,
      });
    }
  }

  const anyActive = reviews.some((r) => isActive(r.status));
  const anyApproved = reviews.some((r) => r.status === "approved");
  return { lines, readyToSend: anyApproved && !anyActive };
}
