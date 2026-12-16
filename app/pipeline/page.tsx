import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { buttonClass } from "@/components/form-field";
import { Pill, reviewTone } from "@/components/ui";
import { deadlineCountdown, pipelineSummary } from "@/lib/display";
import { PIPELINE_COLUMNS, REVIEW_DOCUMENT_LABELS, REVIEW_STATUS_LABELS, type PipelineColumn } from "@/lib/fixed-lists";
import type { ReviewSummaryLine } from "@/lib/rules/review-summary";
import { formatDisplayDate, lisbonToday } from "@/lib/rules/dates";
import { getPipeline } from "@/lib/services/applications";
import type { PipelineCard } from "@/lib/services/types";
import { requireArea } from "@/lib/session";
import { reminderAction } from "./actions";
import { ReminderActions } from "./reminder-actions";

export const metadata: Metadata = { title: "Pipeline · Trilho" };

const COLUMN_LABELS: Record<PipelineColumn, string> = {
  draft: "Draft",
  sent: "Sent",
  in_process: "In process",
  interview: "Interview",
  offer: "Offer",
  closed: "Closed",
};

/** Decorative column dots (the column name carries the meaning). */
const COLUMN_DOTS: Record<PipelineColumn, string> = {
  draft: "bg-fg-muted",
  sent: "bg-primary",
  in_process: "bg-accent",
  interview: "bg-primary",
  offer: "bg-success",
  closed: "bg-brand",
};

// S1 · US03, US05, US17, US20
export default function PipelinePage() {
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-10">
      <Suspense fallback={<p>Loading…</p>}>
        <PipelineContent />
      </Suspense>
    </main>
  );
}

async function PipelineContent() {
  const user = await requireArea("student");
  await connection(); // "today" is per request; R5 runs on every load
  const today = lisbonToday(new Date());
  const { columns } = await getPipeline(user, today);
  const cards = PIPELINE_COLUMNS.flatMap((c) => columns[c]);
  const total = cards.length;
  const followUps = cards.filter((card) => card.reminder).length;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">Pipeline</h1>
          {total > 0 && <p className="mt-1 text-fg-muted">{pipelineSummary(total, followUps)}</p>}
        </div>
        {total > 0 && (
          <Link href="/applications/new" className={buttonClass}>
            + New application
          </Link>
        )}
      </div>

      {total === 0 ? (
        <section className="rounded-lg bg-surface-muted p-6 text-center">
          <p className="mb-4 text-fg-muted">You have not logged any applications yet.</p>
          <Link href="/applications/new" className={buttonClass}>
            Log your first application
          </Link>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {PIPELINE_COLUMNS.map((column) => (
            <section key={column} aria-labelledby={`column-${column}`} className="rounded-xl bg-surface-muted p-3">
              <h2 id={`column-${column}`} className="mb-3 flex items-center gap-2 font-semibold text-accent">
                <span aria-hidden="true" className={`size-2.5 rounded-full ${COLUMN_DOTS[column]}`} />
                {COLUMN_LABELS[column]}
                <span className="ml-auto rounded-full bg-surface-raised px-2 text-sm font-semibold text-fg">
                  {columns[column].length}
                  <span className="sr-only"> {columns[column].length === 1 ? "application" : "applications"}</span>
                </span>
              </h2>
              {columns[column].length > 0 && (
                <ul className="flex flex-col gap-2">
                  {columns[column].map((card) => (
                    <li key={card.id}>
                      <ApplicationCard card={card} today={today} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </>
  );
}

/** US20-7: e.g. "CV · in review (2/3)", "Cover letter · changes requested". */
function reviewLine(line: ReviewSummaryLine): string {
  const step = line.status === "in_review" && line.currentStep !== null ? ` (${line.currentStep}/${line.totalSteps})` : "";
  return `${REVIEW_DOCUMENT_LABELS[line.documentType]} · ${REVIEW_STATUS_LABELS[line.status]}${step}`;
}

function ApplicationCard({ card, today }: { card: PipelineCard; today: string }) {
  // A div, not a link: the reminder buttons cannot sit inside a link.
  // On the rose reminder card, the role uses the main text colour (muted grey fails AA there).
  const muted = card.reminder ? "text-fg" : "text-fg-muted";
  const countdown = card.status === "draft" && card.deadline ? deadlineCountdown(card.deadline, today) : null;
  return (
    <div
      className={`rounded-xl border p-3 shadow-card focus-within:border-primary hover:border-primary ${
        card.reminder ? "border-reminder-bg bg-reminder-bg" : "border-border-subtle bg-surface-raised"
      }`}
    >
      <Link
        href={`/applications/${card.id}`}
        className="block rounded focus:outline-2 focus:outline-offset-2 focus:outline-focus"
      >
        <p className="font-semibold">{card.companyName}</p>
        <p className={`text-sm ${muted}`}>{card.roleTitle}</p>
        <span className="mt-2 flex flex-wrap gap-1.5">
          {card.daysSinceSent === null ? (
            <Pill>Not sent yet</Pill>
          ) : (
            <Pill>
              {card.daysSinceSent} {card.daysSinceSent === 1 ? "day" : "days"}
            </Pill>
          )}
          {countdown && card.deadline && (
            <>
              <Pill>Deadline {formatDisplayDate(card.deadline)}</Pill>
              <Pill tone={countdown.soon ? "reminder" : "neutral"}>{countdown.text}</Pill>
            </>
          )}
          {card.reviews?.lines.map((line) => (
            <Pill key={line.documentType} tone={reviewTone(line.status)}>
              {reviewLine(line)}
            </Pill>
          ))}
          {card.reviews?.readyToSend && <Pill tone="success">Ready to send</Pill>}
          {card.status === "rejected" && <Pill tone="danger">Rejected</Pill>}
          {card.status === "no_response" && <Pill>No response</Pill>}
        </span>
      </Link>
      {card.reminder && (
        <ReminderActions
          daysQuiet={card.reminder.daysQuiet}
          context={`${card.companyName}, ${card.roleTitle}`}
          action={reminderAction.bind(null, card.id)}
        />
      )}
    </div>
  );
}
