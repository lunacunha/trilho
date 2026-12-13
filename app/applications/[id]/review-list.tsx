import { REVIEW_DOCUMENT_LABELS, REVIEW_STATUS_LABELS } from "@/lib/fixed-lists";
import type { ReviewListItem } from "@/lib/services/reviews";
import { openReviewAction, refreshReviewAction } from "./review-actions";
import { ReviewActionsButtons } from "./review-actions-buttons";

type Props = {
  reviews: ReviewListItem[];
  /** US20-6: a sent application's reviews are read-only (no refresh). */
  isDraft: boolean;
};

/**
 * US20-3/4/5/6: the application's reviews as stored in Trilho. Nothing here calls Greenlight
 * and no access link is rendered: "View comments" posts to a Server Action (decision 059).
 */
export function ReviewList({ reviews, isDraft }: Props) {
  if (reviews.length === 0) {
    return <p className="text-sm text-fg-muted">No reviews yet.</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {reviews.map((review) => {
        const document = REVIEW_DOCUMENT_LABELS[review.documentType];
        const active = review.status !== "approved" && review.status !== "cancelled";
        return (
          <li key={review.id} className="rounded border border-border-subtle p-3">
            <p className="font-medium">
              {document} · {REVIEW_STATUS_LABELS[review.status]}
            </p>
            {review.status === "in_review" && review.currentStep !== null && (
              <p className="text-sm text-fg-muted">
                Step {review.currentStep} of {review.totalSteps}
                {review.currentStepName ? ` · ${review.currentStepName}` : ""}
              </p>
            )}
            {review.latestVersion !== null && (
              <p className="text-sm text-fg-muted">Latest version {review.latestVersion}</p>
            )}
            {review.status === "approved" && review.approvedVersion !== null && (
              <p className="text-sm text-fg-muted">Approved version {review.approvedVersion}</p>
            )}
            <ReviewActionsButtons
              context={`${document} review`}
              openAction={review.status === "cancelled" ? undefined : openReviewAction.bind(null, review.id)}
              refreshAction={isDraft && active ? refreshReviewAction.bind(null, review.id) : undefined}
            />
          </li>
        );
      })}
    </ul>
  );
}
