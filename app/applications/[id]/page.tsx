import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { linkClass } from "@/components/form-field";
import { STATUS_LABELS } from "@/lib/fixed-lists";
import { formatDisplayDate, lisbonToday } from "@/lib/rules/dates";
import { getApplication } from "@/lib/services/applications";
import { NotFoundError } from "@/lib/services/errors";
import { listReviews, NOT_A_DRAFT_MESSAGE, type ReviewListItem } from "@/lib/services/reviews";
import type { ApplicationDetail } from "@/lib/services/types";
import { requireArea } from "@/lib/session";
import { changeStatusAction, deleteApplicationAction, markAsSentAction, updateApplicationAction } from "./actions";
import { DeleteApplication } from "./delete-application";
import { EditApplicationForm } from "./edit-application-form";
import { MarkAsSentForm } from "./mark-as-sent-form";
import { RequestReviewForm } from "./request-review-form";
import { requestReviewAction } from "./review-actions";
import { ReviewList } from "./review-list";
import { StatusChangeForm } from "./status-change-form";

export const metadata: Metadata = { title: "Application · Trilho" };

type Props = { params: Promise<{ id: string }> };

// S3 · US04, US17, US20
export default function ApplicationPage({ params }: Props) {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10">
      <p className="mb-2 text-sm">
        <Link href="/pipeline" className={linkClass}>
          ← Pipeline
        </Link>
      </p>
      <Suspense fallback={<p>Loading…</p>}>
        <ApplicationContent params={params} />
      </Suspense>
    </main>
  );
}

async function ApplicationContent({ params }: Props) {
  const user = await requireArea("student");
  await connection(); // "today" is per request
  const { id } = await params;
  const today = lisbonToday(new Date());

  let detail: ApplicationDetail;
  let reviews: ReviewListItem[];
  try {
    // Stored review state only: Greenlight is never called on page load (decision 059)
    [detail, reviews] = await Promise.all([getApplication(user, id), listReviews(user, id)]);
  } catch (error) {
    if (error instanceof NotFoundError) notFound(); // US03-3: same page for missing and foreign ids
    throw error;
  }
  const isDraft = detail.currentStatus === "draft";

  return (
    <>
      <header className="mb-8">
        <h1 className="text-2xl font-semibold">
          <Link href={`/companies/${detail.company.id}`} className={linkClass}>
            {detail.company.name}
          </Link>
        </h1>
        <p className="text-lg">{detail.roleTitle}</p>
        {/* T3 (docs/ux-review.md): say where the response time is, not only link the name */}
        <p className="mt-1 text-sm">
          <Link href={`/companies/${detail.company.id}`} className={linkClass}>
            How long does {detail.company.name} usually take to reply?
          </Link>
        </p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-fg-muted">Status</dt>
          <dd className="font-medium">{STATUS_LABELS[detail.currentStatus]}</dd>
          <dt className="text-fg-muted">Sector</dt>
          <dd>{detail.sector}</dd>
          <dt className="text-fg-muted">Channel</dt>
          <dd>{detail.channel}</dd>
          <dt className="text-fg-muted">Job type</dt>
          <dd>{detail.jobType}</dd>
          <dt className="text-fg-muted">Date sent</dt>
          <dd>{detail.dateSent ? formatDisplayDate(detail.dateSent) : "Not sent yet"}</dd>
          {detail.deadline && (
            <>
              <dt className="text-fg-muted">Deadline</dt>
              <dd>{formatDisplayDate(detail.deadline)}</dd>
            </>
          )}
        </dl>
      </header>

      {isDraft ? (
        <section aria-labelledby="mark-as-sent" className="mb-8">
          <h2 id="mark-as-sent" className="mb-3 text-lg font-semibold">
            Mark as sent
          </h2>
          <MarkAsSentForm today={today} action={markAsSentAction.bind(null, detail.id)} />
        </section>
      ) : (
        <section aria-labelledby="change-status" className="mb-8">
          <h2 id="change-status" className="mb-3 text-lg font-semibold">
            Change status
          </h2>
          <StatusChangeForm
            today={today}
            currentStatus={detail.currentStatus}
            action={changeStatusAction.bind(null, detail.id)}
          />
        </section>
      )}

      {/* US20-6: a sent application shows its reviews read-only, and nothing when it has none */}
      {(isDraft || reviews.length > 0) && (
        <section aria-labelledby="document-review" className="mb-8">
          <h2 id="document-review" className="mb-3 text-lg font-semibold">
            Document review
          </h2>
          {isDraft ? (
            <div className="mb-4">
              <RequestReviewForm action={requestReviewAction.bind(null, detail.id)} />
            </div>
          ) : (
            <p className="mb-3 text-sm text-fg-muted">{NOT_A_DRAFT_MESSAGE}</p>
          )}
          <ReviewList reviews={reviews} isDraft={isDraft} />
        </section>
      )}

      <section aria-labelledby="history" className="mb-8">
        <h2 id="history" className="mb-3 text-lg font-semibold">
          History
        </h2>
        {isDraft && (
          <p className="text-sm text-fg-muted">The history starts when you mark the application as sent.</p>
        )}
        <ol className="flex flex-col gap-2">
          {detail.history.map((entry, i) => (
            <li key={i} className="rounded border border-border-subtle p-3">
              <p className="font-medium">
                {STATUS_LABELS[entry.status]}
                {entry.isAutomatic && <span className="ml-2 text-sm font-normal text-fg-muted">(automatic)</span>}
              </p>
              <p className="text-sm text-fg-muted">
                {formatDisplayDate(entry.changedOn)} · after {entry.daysAfterSent}{" "}
                {entry.daysAfterSent === 1 ? "day" : "days"}
              </p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="edit" className="mb-8">
        <details>
          <summary id="edit" className="cursor-pointer text-lg font-semibold">
            Edit application
          </summary>
          <div className="mt-4">
            <EditApplicationForm
              today={today}
              sendState={isDraft ? "draft" : "sent"}
              initialValues={{
                company: detail.company.name,
                roleTitle: detail.roleTitle,
                sector: detail.sector,
                channel: detail.channel,
                jobType: detail.jobType,
                sendState: isDraft ? "draft" : "sent",
                dateSent: detail.dateSent ?? "",
                deadline: detail.deadline ?? "",
              }}
              action={updateApplicationAction.bind(null, detail.id)}
            />
          </div>
        </details>
      </section>

      <section aria-labelledby="delete">
        <h2 id="delete" className="sr-only">
          Delete
        </h2>
        <DeleteApplication action={deleteApplicationAction.bind(null, detail.id)} />
      </section>
    </>
  );
}
