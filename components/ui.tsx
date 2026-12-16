// Shared visual building blocks (cards and pills). Semantic tokens only (decision 047);
// every text/background pair here is checked in tests/unit/contrast.test.ts.
import type { ReactNode } from "react";
import type { ApplicationStatus, ReviewStatus } from "@/db/schema";

/** Raised card: subtle border, soft shadow in the light theme (none in dark). */
export const cardClass = "rounded-xl border border-border-subtle bg-surface-raised p-4 shadow-card sm:p-5";

/** Card title (h2). */
export const cardTitleClass = "text-lg font-semibold";

export type PillTone = "neutral" | "info" | "success" | "danger" | "reminder";

const PILL_TONES: Record<PillTone, string> = {
  neutral: "bg-secondary text-fg",
  info: "bg-surface-muted text-accent",
  success: "bg-success-bg text-success",
  danger: "bg-danger-bg text-danger",
  reminder: "bg-reminder-bg text-reminder-fg",
};

export function Pill({ tone = "neutral", children }: { tone?: PillTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-lg px-2.5 py-0.5 text-sm leading-snug font-medium ${PILL_TONES[tone]}`}>
      {children}
    </span>
  );
}

/** Review status → pill tone: in review, changes requested, approved stand out; the rest are neutral. */
export function reviewTone(status: ReviewStatus): PillTone {
  switch (status) {
    case "in_review":
      return "info";
    case "changes_requested":
      return "reminder";
    case "approved":
      return "success";
    default:
      return "neutral";
  }
}

/** Application status → pill tone. */
export function statusTone(status: ApplicationStatus): PillTone {
  if (status === "offer") return "success";
  if (status === "rejected") return "danger";
  if (status === "draft" || status === "no_response") return "neutral";
  return "info";
}

/** Quiet pill link (e.g. "Pipeline" back link): no underline, 44 px target. */
export const pillLinkClass =
  "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-fg-muted hover:bg-secondary hover:text-fg focus:outline-2 focus:outline-offset-2 focus:outline-focus";
