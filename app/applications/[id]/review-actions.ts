"use server";

import { refresh } from "next/cache";
import { notFound, redirect } from "next/navigation";
import type { ReviewDocumentType } from "@/db/schema";
import { ConflictError, NotFoundError, ServiceUnavailableError, ValidationError } from "@/lib/services/errors";
import { getReviewAccessLink, reconcileReview, requestReview } from "@/lib/services/reviews";
import { requireArea } from "@/lib/session";
import {
  NO_CHANGES_MESSAGE,
  OPEN_FAILED_MESSAGE,
  REFRESH_FAILED_MESSAGE,
  REQUEST_FAILED_MESSAGE,
  REVIEW_REQUESTED_MESSAGE,
  STATUS_UPDATED_MESSAGE,
  type ReviewActionState,
} from "./review-messages";

// US20: Greenlight reviews on the application detail page. Bound to the application or
// review id by the page. The service checks ownership, the draft status (US19-1) and one
// active review per document (US19-2); these actions only call it and map its errors.

/** The service's own messages are short and safe to show (US19-2, US19-6, US19-1, US19-5). */
const isShownAsIs = (error: unknown): error is Error =>
  error instanceof ConflictError || error instanceof ServiceUnavailableError || error instanceof ValidationError;

/** US20-1/2: asks Greenlight to review one document of this draft. */
export async function requestReviewAction(
  applicationId: string,
  prev: ReviewActionState,
  formData: FormData,
): Promise<ReviewActionState> {
  const user = await requireArea("student");
  const submitId = (prev.submitId ?? 0) + 1;
  const documentType = String(formData.get("documentType") ?? "");

  try {
    // The service validates the document type against the fixed list
    await requestReview(user, applicationId, documentType as ReviewDocumentType);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (isShownAsIs(error)) return { error: error.message, submitId };
    console.error("Request review failed", error instanceof Error ? error.message : "unknown error");
    return { error: REQUEST_FAILED_MESSAGE, submitId };
  }

  refresh();
  return { status: REVIEW_REQUESTED_MESSAGE, submitId };
}

/**
 * US20-4, decision 059: a new access link is created at click time and the browser is sent
 * to it. The URL is a secret: it is never returned in the state, rendered, stored or logged.
 */
export async function openReviewAction(reviewId: string, prev: ReviewActionState): Promise<ReviewActionState> {
  const user = await requireArea("student");
  const submitId = (prev.submitId ?? 0) + 1;

  let url: string;
  try {
    ({ url } = await getReviewAccessLink(user, reviewId));
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (isShownAsIs(error)) return { error: error.message, submitId };
    console.error("Open review failed", error instanceof Error ? error.message : "unknown error");
    return { error: OPEN_FAILED_MESSAGE, submitId };
  }

  // Outside the try: redirect() works by throwing (Next.js docs)
  redirect(url);
}

/** US20-5, R15, decision 059: catches up with Greenlight for one review, only when asked. */
export async function refreshReviewAction(reviewId: string, prev: ReviewActionState): Promise<ReviewActionState> {
  const user = await requireArea("student");
  const submitId = (prev.submitId ?? 0) + 1;

  let applied: boolean;
  try {
    // Never throws on Greenlight failures (US19-7): the stored state stays, "No changes"
    applied = (await reconcileReview(user, reviewId)).outcome === "applied";
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    console.error("Refresh review failed", error instanceof Error ? error.message : "unknown error");
    return { error: REFRESH_FAILED_MESSAGE, submitId };
  }

  if (applied) refresh();
  return { status: applied ? STATUS_UPDATED_MESSAGE : NO_CHANGES_MESSAGE, submitId };
}
