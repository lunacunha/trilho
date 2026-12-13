// Greenlight review requests.
// - US18: kept in sync by Greenlight's webhook (decision 055).
// - US19: requested, opened, caught up (R15) and cancelled through Greenlight's API
//   (`lib/greenlight/client.ts`, decisions 056–058).
// - US20: listed for the detail page (stored state only; Greenlight is never called on load,
//   decision 059).
//
// Authorization: the webhook has no Trilho user. Its caller is Greenlight, authenticated by
// the R13 signature in the route handler before this service is called. The event can only
// touch the review it names, and only if that review belongs to the application it names.
// Every other function receives the current user and only touches that student's reviews.
import { and, desc, eq, notInArray } from "drizzle-orm";
import { z } from "zod";
import { db, withTransaction } from "../../db/client.ts";
import {
  application,
  company,
  jobType,
  reviewDocumentType,
  reviewRequest,
  user as userTable,
  webhookEvent,
  type ReviewDocumentType,
  type ReviewStatus,
} from "../../db/schema.ts";
import {
  cancelReviewRequest,
  createAccessLink,
  createReviewRequest,
  getReviewRequest,
  type GreenlightReviewRequest,
} from "../greenlight/client.ts";
import { GreenlightConflictError, GreenlightError } from "../greenlight/errors.ts";
import { decideReconciliation } from "../rules/review-reconcile.ts";
import {
  decideReviewEvent,
  REVIEW_STATUSES,
  TERMINAL_REVIEW_STATUSES,
  type ReviewEventIgnoreReason,
} from "../rules/review-event.ts";
import type { GreenlightWebhookEvent } from "../validation.ts";
import { AccessDeniedError, ConflictError, NotFoundError, ServiceUnavailableError, ValidationError } from "./errors.ts";
import type { CurrentUser } from "./types.ts";

export type ApplyWebhookResult =
  | { outcome: "applied" }
  | { outcome: "duplicate" }
  | { outcome: "ignored"; reason: ReviewEventIgnoreReason };

/**
 * Applies one validated webhook event in a single transaction:
 * 1. lock the review named by `reviewRequestId` (concurrent events for it run one after
 *    the other); unknown review, or one of another application → NotFoundError;
 * 2. record the `eventId`; already recorded → "duplicate", nothing changes;
 * 3. R14 decides; if applied, the review takes the state in `data`.
 * Ignored events are recorded with `applied = false`, so a retry is a duplicate.
 */
export async function applyWebhookEvent(event: GreenlightWebhookEvent): Promise<ApplyWebhookResult> {
  return withTransaction(async (tx) => {
    const [review] = await tx
      .select({
        id: reviewRequest.id,
        applicationId: reviewRequest.applicationId,
        status: reviewRequest.status,
        lastSequence: reviewRequest.lastSequence,
      })
      .from(reviewRequest)
      .where(eq(reviewRequest.greenlightId, event.reviewRequestId))
      .for("update");
    if (!review || review.applicationId !== event.externalApplicationId) throw new NotFoundError();

    const decision = decideReviewEvent(event, review);

    const inserted = await tx
      .insert(webhookEvent)
      .values({
        eventId: event.eventId,
        reviewRequestId: review.id,
        type: event.type,
        sequence: event.sequence,
        applied: decision.kind === "apply",
      })
      .onConflictDoNothing({ target: webhookEvent.eventId })
      .returning({ eventId: webhookEvent.eventId });
    if (inserted.length === 0) return { outcome: "duplicate" };

    if (decision.kind === "ignore") return { outcome: "ignored", reason: decision.reason };

    await tx.update(reviewRequest).set(decision.update).where(eq(reviewRequest.id, review.id));
    return { outcome: "applied" };
  });
}

// ---------- US19: requests to Greenlight ----------

export const ACTIVE_REVIEW_MESSAGE = "A review of this document is already in progress.";
export const CANCELLED_REVIEW_MESSAGE = "This review was cancelled.";
export const NOT_A_DRAFT_MESSAGE = "Reviews can only be requested before the application is sent.";
export const UNAVAILABLE_MESSAGE = "The review service is unavailable. Try again in a few minutes.";

const idSchema = z.uuid();
const documentTypeSchema = z.enum(reviewDocumentType.enumValues);
const TERMINAL = [...TERMINAL_REVIEW_STATUSES];
const isKnownStatus = (status: string) => (REVIEW_STATUSES as readonly string[]).includes(status);
/** Contract limit of `student.displayName` (greenlight-api.yaml). */
export const DISPLAY_NAME_MAX = 200;

/** Cuts a name to the contract limit, counting characters (code points) as JSON Schema does. */
export function contractDisplayName(name: string): string {
  const chars = Array.from(name);
  return chars.length <= DISPLAY_NAME_MAX ? name : chars.slice(0, DISPLAY_NAME_MAX).join("");
}

function requireStudent(user: CurrentUser): void {
  if (user.role !== "student") throw new AccessDeniedError();
}

/** Logs a Greenlight failure (its message never holds secrets) and returns the error the student sees. */
function unavailable(operation: string, error: unknown): ServiceUnavailableError {
  console.error(`Greenlight ${operation} failed:`, error instanceof Error ? error.message : "unknown error");
  return new ServiceUnavailableError(UNAVAILABLE_MESSAGE);
}

/** Postgres unique violation, wherever the driver wrapped it. */
function isUniqueViolation(error: unknown): boolean {
  let e: unknown = error;
  for (let depth = 0; depth < 5 && typeof e === "object" && e !== null; depth += 1) {
    if ((e as { code?: unknown }).code === "23505") return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/** Cancels reviews in Greenlight, in parallel, never throwing; failures are logged with the Greenlight id only. */
async function cancelInGreenlight(greenlightIds: string[], context: string): Promise<void> {
  const results = await Promise.allSettled(greenlightIds.map((id) => cancelReviewRequest(id)));
  results.forEach((result, i) => {
    if (result.status === "fulfilled") return;
    const reason = result.reason;
    // 409: already approved or cancelled in Greenlight, nothing left to do
    if (reason instanceof GreenlightConflictError) return;
    console.warn(
      `Greenlight review ${greenlightIds[i]} could not be cancelled (${context}):`,
      reason instanceof Error ? reason.message : "unknown error",
    );
  });
}

/**
 * US19-8, decision 056: cancels in Greenlight the active reviews of the student's
 * application (or of all her applications), best effort. Never throws: the caller deletes
 * in Trilho whatever happens here.
 */
export async function cancelActiveReviewsBeforeDelete(
  user: CurrentUser,
  scope: { applicationId: string } | { allApplications: true },
): Promise<void> {
  const owned =
    "applicationId" in scope
      ? and(eq(application.userId, user.id), eq(application.id, scope.applicationId))
      : eq(application.userId, user.id);
  try {
    const active = await db
      .select({ greenlightId: reviewRequest.greenlightId })
      .from(reviewRequest)
      .innerJoin(application, eq(application.id, reviewRequest.applicationId))
      .where(and(owned, notInArray(reviewRequest.status, TERMINAL)));
    if (active.length === 0) return;
    await cancelInGreenlight(
      active.map((r) => r.greenlightId),
      "deleted in Trilho anyway",
    );
  } catch (error) {
    console.warn("Cancelling Greenlight reviews before a delete failed:", error instanceof Error ? error.message : error);
  }
}

/**
 * US19-1/2/3/4/6: asks Greenlight to review one document of the student's draft, then
 * stores the review with the returned state (last applied sequence = returned sequence).
 * If the review cannot be stored, it is cancelled in Greenlight (decision 057).
 */
export async function requestReview(
  user: CurrentUser,
  applicationId: string,
  documentType: ReviewDocumentType,
): Promise<{ id: string }> {
  requireStudent(user);
  if (!idSchema.safeParse(applicationId).success) throw new NotFoundError();
  const type = documentTypeSchema.safeParse(documentType);
  if (!type.success) throw new ValidationError("documentType", "Choose a CV, cover letter or portfolio.");

  const [app] = await db
    .select({
      id: application.id,
      currentStatus: application.currentStatus,
      roleTitle: application.roleTitle,
      deadline: application.deadline,
      company: company.name,
      jobType: jobType.name,
      studentName: userTable.name,
    })
    .from(application)
    .innerJoin(company, eq(company.id, application.companyId))
    .innerJoin(jobType, eq(jobType.id, application.jobTypeId))
    .innerJoin(userTable, eq(userTable.id, application.userId))
    .where(and(eq(application.id, applicationId), eq(application.userId, user.id)));
  if (!app) throw new NotFoundError();
  // Decision 054: reviews happen before the application is sent
  if (app.currentStatus !== "draft") throw new ValidationError("application", NOT_A_DRAFT_MESSAGE);

  const [active] = await db
    .select({ id: reviewRequest.id })
    .from(reviewRequest)
    .where(
      and(
        eq(reviewRequest.applicationId, app.id),
        eq(reviewRequest.documentType, type.data),
        notInArray(reviewRequest.status, TERMINAL),
      ),
    );
  if (active) throw new ConflictError(ACTIVE_REVIEW_MESSAGE);

  // US19-4: exactly what the contract lists — never the email or any other application data
  let created: GreenlightReviewRequest;
  try {
    created = await createReviewRequest({
      externalApplicationId: app.id,
      documentType: type.data,
      job: {
        company: app.company,
        role: app.roleTitle,
        jobType: app.jobType,
        ...(app.deadline ? { deadline: app.deadline } : {}),
      },
      student: { externalUserId: user.id, displayName: contractDisplayName(app.studentName) },
    });
  } catch (error) {
    if (error instanceof GreenlightConflictError) throw new ConflictError(ACTIVE_REVIEW_MESSAGE);
    throw unavailable("create review request", error);
  }

  if (created.externalApplicationId !== app.id || !isKnownStatus(created.status)) {
    await cancelInGreenlight([created.id], "unexpected create response");
    throw unavailable("create review request", new Error("response for another application or with an unknown status"));
  }

  try {
    const [row] = await db
      .insert(reviewRequest)
      .values({
        applicationId: app.id,
        greenlightId: created.id,
        documentType: type.data,
        status: created.status as (typeof REVIEW_STATUSES)[number],
        currentStep: created.currentStep,
        totalSteps: created.totalSteps,
        currentStepName: created.currentStepName,
        latestVersion: created.latestVersion,
        approvedVersion: created.status === "approved" ? created.approvedVersion : null,
        lastSequence: created.sequence,
      })
      .returning({ id: reviewRequest.id });
    return { id: row.id };
  } catch (error) {
    // Decision 057: a review Trilho cannot store must not stay active in Greenlight
    console.error(
      `Storing Greenlight review ${created.id} failed; cancelling it:`,
      error instanceof Error ? error.message : "unknown error",
    );
    await cancelInGreenlight([created.id], "not stored in Trilho");
    if (isUniqueViolation(error)) throw new ConflictError(ACTIVE_REVIEW_MESSAGE);
    throw error;
  }
}

/** A review as the detail page shows it (US20-3). Never Greenlight's id or an access link. */
export type ReviewListItem = {
  id: string;
  documentType: ReviewDocumentType;
  status: ReviewStatus;
  currentStep: number | null;
  totalSteps: number;
  currentStepName: string | null;
  latestVersion: number | null;
  approvedVersion: number | null;
};

/**
 * US20-3: the reviews of one of the student's applications, newest first, as stored in
 * Trilho (no call to Greenlight). Missing, malformed or another student's id → NotFoundError.
 */
export async function listReviews(user: CurrentUser, applicationId: string): Promise<ReviewListItem[]> {
  requireStudent(user);
  if (!idSchema.safeParse(applicationId).success) throw new NotFoundError();
  const [owned] = await db
    .select({ id: application.id })
    .from(application)
    .where(and(eq(application.id, applicationId), eq(application.userId, user.id)));
  if (!owned) throw new NotFoundError();
  return db
    .select({
      id: reviewRequest.id,
      documentType: reviewRequest.documentType,
      status: reviewRequest.status,
      currentStep: reviewRequest.currentStep,
      totalSteps: reviewRequest.totalSteps,
      currentStepName: reviewRequest.currentStepName,
      latestVersion: reviewRequest.latestVersion,
      approvedVersion: reviewRequest.approvedVersion,
    })
    .from(reviewRequest)
    .where(eq(reviewRequest.applicationId, owned.id))
    .orderBy(desc(reviewRequest.createdAt), desc(reviewRequest.id));
}

/** The student's review (through its application), or NotFoundError — same for missing, malformed and others'. */
async function ownedReview(user: CurrentUser, reviewId: string) {
  requireStudent(user);
  if (!idSchema.safeParse(reviewId).success) throw new NotFoundError();
  const [row] = await db
    .select({
      id: reviewRequest.id,
      applicationId: reviewRequest.applicationId,
      greenlightId: reviewRequest.greenlightId,
      status: reviewRequest.status,
      lastSequence: reviewRequest.lastSequence,
    })
    .from(reviewRequest)
    .innerJoin(application, eq(application.id, reviewRequest.applicationId))
    .where(and(eq(reviewRequest.id, reviewId), eq(application.userId, user.id)));
  if (!row) throw new NotFoundError();
  return row;
}

/**
 * US19-5: a new temporary link to the review in Greenlight's portal. Owner only; not for a
 * cancelled review. The URL is a secret: never stored or logged.
 */
export async function getReviewAccessLink(
  user: CurrentUser,
  reviewId: string,
): Promise<{ url: string; expiresAt: string }> {
  const review = await ownedReview(user, reviewId);
  if (review.status === "cancelled") throw new ConflictError(CANCELLED_REVIEW_MESSAGE);
  try {
    const { url, expiresAt } = await createAccessLink(review.greenlightId);
    return { url, expiresAt };
  } catch (error) {
    if (error instanceof GreenlightConflictError) throw new ConflictError(CANCELLED_REVIEW_MESSAGE);
    throw unavailable("create access link", error);
  }
}

export type ReconcileResult = { outcome: "applied" | "unchanged" };

/**
 * US19-7, R15: reads the review from Greenlight and applies it only if it is newer. A
 * terminal review is not read again. Any failure leaves the stored state as it is and is
 * only logged: the student is not shown an error.
 */
export async function reconcileReview(user: CurrentUser, reviewId: string): Promise<ReconcileResult> {
  const review = await ownedReview(user, reviewId);
  if ((TERMINAL as string[]).includes(review.status)) return { outcome: "unchanged" };

  try {
    const remote = await getReviewRequest(review.greenlightId);
    if (remote.id !== review.greenlightId || remote.externalApplicationId !== review.applicationId) {
      console.warn(`Greenlight review ${review.greenlightId}: GET returned another review; ignored`);
      return { outcome: "unchanged" };
    }
    return await withTransaction(async (tx) => {
      // Lock and re-read: a webhook may have moved the review on since the first read
      const [fresh] = await tx
        .select({ status: reviewRequest.status, lastSequence: reviewRequest.lastSequence })
        .from(reviewRequest)
        .where(eq(reviewRequest.id, review.id))
        .for("update");
      if (!fresh) return { outcome: "unchanged" } as const;
      const decision = decideReconciliation(remote, fresh);
      if (decision.kind === "ignore") return { outcome: "unchanged" } as const;
      await tx.update(reviewRequest).set(decision.update).where(eq(reviewRequest.id, review.id));
      return { outcome: "applied" } as const;
    });
  } catch (error) {
    const what = error instanceof GreenlightError ? error.message : error instanceof Error ? error.message : "unknown error";
    console.warn(`Greenlight review ${review.greenlightId}: reconciliation failed, state unchanged:`, what);
    return { outcome: "unchanged" };
  }
}
