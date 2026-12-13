import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { buttonClass } from "@/components/form-field";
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
  const { columns } = await getPipeline(user, lisbonToday(new Date()));
  const total = PIPELINE_COLUMNS.reduce((sum, c) => sum + columns[c].length, 0);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Pipeline</h1>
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
            <section key={column} aria-labelledby={`column-${column}`} className="rounded-lg bg-surface-muted p-3">
              <h2 id={`column-${column}`} className="mb-3 font-semibold text-accent">
                {COLUMN_LABELS[column]} ({columns[column].length})
              </h2>
              {columns[column].length > 0 && (
                <ul className="flex flex-col gap-2">
                  {columns[column].map((card) => (
                    <li key={card.id}>
                      <ApplicationCard card={card} />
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

function ApplicationCard({ card }: { card: PipelineCard }) {
  // A div, not a link: the reminder buttons cannot sit inside a link.
  // On the rose reminder card, secondary lines use the main text colour (muted grey fails AA there).
  const muted = card.reminder ? "text-fg" : "text-fg-muted";
  return (
    <div
      className={`rounded-lg border p-3 shadow-sm focus-within:border-primary hover:border-primary ${
        card.reminder ? "border-reminder-bg bg-reminder-bg" : "border-border-subtle bg-surface-raised"
      }`}
    >
      <Link
        href={`/applications/${card.id}`}
        className="block rounded focus:outline-2 focus:outline-offset-2 focus:outline-focus"
      >
        <p className="font-semibold">{card.companyName}</p>
        <p className={`text-sm ${muted}`}>{card.roleTitle}</p>
        {card.daysSinceSent === null ? (
          <p className={`mt-1 text-sm ${muted}`}>Not sent yet</p>
        ) : (
          <p className={`mt-1 text-sm ${muted}`}>
            {card.daysSinceSent} {card.daysSinceSent === 1 ? "day" : "days"}
          </p>
        )}
        {card.status === "draft" && card.deadline && (
          <p className={`mt-1 text-sm ${muted}`}>Deadline {formatDisplayDate(card.deadline)}</p>
        )}
        {card.reviews?.lines.map((line) => (
          <p key={line.documentType} className={`mt-1 text-sm ${muted}`}>
            {reviewLine(line)}
          </p>
        ))}
        {card.reviews?.readyToSend && <p className="mt-1 text-sm font-medium text-success">Ready to send</p>}
        {card.status === "rejected" && <p className="mt-1 text-sm font-medium text-danger">Rejected</p>}
        {card.status === "no_response" && <p className={`mt-1 text-sm font-medium ${muted}`}>No response</p>}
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
