import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { ArrowLeftIcon, ArrowUpRightIcon, ChevronRightIcon } from "@/components/icons";
import { cardClass, cardTitleClass, Pill, pillLinkClass, statusTone } from "@/components/ui";
import { deadlineCountdown } from "@/lib/display";
import { STATUS_LABELS } from "@/lib/fixed-lists";
import { formatDisplayDate, lisbonToday } from "@/lib/rules/dates";
import { getApplication } from "@/lib/services/applications";
import { NotFoundError } from "@/lib/services/errors";
import { listReviews, NOT_A_DRAFT_MESSAGE, type ReviewListItem } from "@/lib/services/reviews";
import type { ApplicationDetail } from "@/lib/services/types";
import { requireArea } from "@/lib/session";
import { changeStatusAction, deleteApplicationAction, markAsSentAction, updateApplicationAction } from "./actions";
import { DeleteApplication } from "./delete-application";
import { DetailsCard } from "./details-card";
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
    <main className="mx-auto w-full max-w-5xl px-4 py-8">
      <p className="-ml-3 mb-4">
        <Link href="/pipeline" className={pillLinkClass}>
          <ArrowLeftIcon />
          Pipeline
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
  const companyHref = `/companies/${detail.company.id}`;
  // Days left only matter before sending: a sent application's deadline is past history
  const countdown = isDraft && detail.deadline ? deadlineCountdown(detail.deadline, today) : null;

  return (
    <>
      <header className="mb-8">
        <h1 className="text-3xl font-semibold sm:text-4xl">
          {/* US06-6: the company name leads to the company page */}
          <Link
            href={companyHref}
            className="inline-flex items-center gap-2 rounded text-brand hover:opacity-80 focus:outline-2 focus:outline-offset-2 focus:outline-focus"
          >
            {detail.company.name}
            <ArrowUpRightIcon className="size-5" />
          </Link>
        </h1>
        <p className="mt-1 text-lg">{detail.roleTitle}</p>
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Summary">
          <li>
            <Pill tone={statusTone(detail.currentStatus)}>{STATUS_LABELS[detail.currentStatus]}</Pill>
          </li>
          {detail.deadline && (
            <li>
              <Pill>Deadline {formatDisplayDate(detail.deadline)}</Pill>
            </li>
          )}
          {countdown && (
            <li>
              <Pill tone={countdown.soon ? "reminder" : "neutral"}>{countdown.text}</Pill>
            </li>
          )}
          <li>
            <Pill>{detail.sector}</Pill>
          </li>
        </ul>
      </header>

      {/* DOM order = mobile order: actions right after the header; on desktop they sit on the right */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:grid-rows-[auto_1fr]">
        <div className="flex flex-col gap-6 lg:col-start-3 lg:row-start-1">
          {isDraft ? (
            <section aria-labelledby="next-step" className={cardClass}>
              <h2 id="next-step" className={`${cardTitleClass} mb-3`}>
                Next step
              </h2>
              <MarkAsSentForm today={today} action={markAsSentAction.bind(null, detail.id)} />
            </section>
          ) : (
            <section aria-labelledby="change-status" className={cardClass}>
              <h2 id="change-status" className={`${cardTitleClass} mb-3`}>
                Change status
              </h2>
              <StatusChangeForm
                today={today}
                currentStatus={detail.currentStatus}
                action={changeStatusAction.bind(null, detail.id)}
              />
            </section>
          )}

          {isDraft && (
            <section aria-labelledby="request-review" className={cardClass}>
              <h2 id="request-review" className={`${cardTitleClass} mb-3`}>
                Request a review
              </h2>
              <RequestReviewForm action={requestReviewAction.bind(null, detail.id)} />
            </section>
          )}

          {/* T3 (docs/ux-review.md): say where the response time is, not only link the name */}
          <Link
            href={companyHref}
            className={`${cardClass} flex items-center justify-between gap-3 font-medium text-primary hover:border-primary hover:text-primary-hover focus:outline-2 focus:outline-offset-2 focus:outline-focus`}
          >
            How long does {detail.company.name} usually take to reply?
            <ChevronRightIcon className="size-5" />
          </Link>
        </div>

        <div className="flex flex-col gap-6 lg:col-span-2 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <DetailsCard
            editForm={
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
            }
          >
            <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
              <Detail label="Status">{STATUS_LABELS[detail.currentStatus]}</Detail>
              <Detail label="Sector">{detail.sector}</Detail>
              <Detail label="Channel">{detail.channel}</Detail>
              <Detail label="Job type">{detail.jobType}</Detail>
              <Detail label="Date sent">{detail.dateSent ? formatDisplayDate(detail.dateSent) : "Not sent yet"}</Detail>
              {detail.deadline && <Detail label="Deadline">{formatDisplayDate(detail.deadline)}</Detail>}
            </dl>
          </DetailsCard>

          {/* US20-6: a sent application shows its reviews read-only, and nothing when it has none */}
          {(isDraft || reviews.length > 0) && (
            <section aria-labelledby="document-reviews" className={cardClass}>
              <h2 id="document-reviews" className={`${cardTitleClass} mb-3`}>
                Document reviews
              </h2>
              {!isDraft && <p className="mb-3 text-sm text-fg-muted">{NOT_A_DRAFT_MESSAGE}</p>}
              <ReviewList reviews={reviews} isDraft={isDraft} />
            </section>
          )}

          <section aria-labelledby="history" className={cardClass}>
            <h2 id="history" className={`${cardTitleClass} mb-4`}>
              History
            </h2>
            {isDraft && (
              <p className="text-sm text-fg-muted">The history starts when you mark the application as sent.</p>
            )}
            {detail.history.length > 0 && (
              <ol className="relative ml-1.5 border-l-2 border-border-subtle">
                {detail.history.map((entry, i) => (
                  <li key={i} className="relative pb-5 pl-5 last:pb-0">
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 -left-[7px] size-3 rounded-full border-2 border-surface-raised bg-primary"
                    />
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
            )}
          </section>
        </div>

        <section aria-labelledby="delete" className="lg:col-start-3 lg:row-start-2 lg:self-start">
          <h2 id="delete" className="sr-only">
            Delete
          </h2>
          <DeleteApplication action={deleteApplicationAction.bind(null, detail.id)} />
        </section>
      </div>
    </>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}
