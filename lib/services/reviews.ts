// US18: Greenlight review requests, kept in sync by Greenlight's webhook (decision 055).
//
// Authorization: the webhook has no Trilho user. Its caller is Greenlight, authenticated by
// the R13 signature in the route handler before this service is called. The event can only
// touch the review it names, and only if that review belongs to the application it names.
import { eq } from "drizzle-orm";
import { withTransaction } from "../../db/client.ts";
import { reviewRequest, webhookEvent } from "../../db/schema.ts";
import { decideReviewEvent, type ReviewEventIgnoreReason } from "../rules/review-event.ts";
import type { GreenlightWebhookEvent } from "../validation.ts";
import { NotFoundError } from "./errors.ts";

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
