import { Pill, reviewTone } from "@/components/ui";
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
    <ul className="flex flex-col gap-3">
      {reviews.map((review) => {
        const document = REVIEW_DOCUMENT_LABELS[review.documentType];
        const active = review.status !== "approved" && review.status !== "cancelled";
        // Approved fills the whole bar; otherwise up to the current step
        const filled = review.status === "approved" ? review.totalSteps : review.currentStep;
        return (
          <li key={review.id} className="rounded-lg border border-border-subtle bg-surface p-4">
            <p>
              <Pill tone={reviewTone(review.status)}>{`${document} · ${REVIEW_STATUS_LABELS[review.status]}`}</Pill>
            </p>
            {filled !== null && review.status !== "cancelled" && (
              // Decorative: the "Step N of M" text below says the same in words
              <div aria-hidden="true" className="mt-3 flex gap-1.5">
                {Array.from({ length: review.totalSteps }, (_, i) => (
                  <span
                    key={i}
                    data-step-filled={i < filled ? "true" : undefined}
                    className={`h-1.5 flex-1 rounded-full ${i < filled ? "bg-primary" : "bg-border-subtle"}`}
                  />
                ))}
              </div>
            )}
            <div className="mt-2">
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
            </div>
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
