// US20: messages of the review actions. Kept out of review-actions.ts, which as a
// "use server" file may only export async functions.

export type ReviewActionState = {
  /** Shown with role="status". */
  status?: string;
  /** Shown with role="alert". */
  error?: string;
  /** Changes on every submit, so the same message is announced again. */
  submitId?: number;
};

export const REVIEW_REQUESTED_MESSAGE = "Review requested.";
export const REQUEST_FAILED_MESSAGE = "We could not request the review. Try again in a moment.";
export const OPEN_FAILED_MESSAGE = "We could not open the review. Try again in a moment.";
export const STATUS_UPDATED_MESSAGE = "Status updated";
export const NO_CHANGES_MESSAGE = "No changes";
export const REFRESH_FAILED_MESSAGE = "We could not refresh the status. Try again in a moment.";
