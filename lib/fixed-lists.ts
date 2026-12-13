// Fixed lists (SPEC §4, §5). Loaded into the database by the seed; not editable in the MVP.
// Imported by db/seed.ts (run with native Node), so imports here use relative `.ts` paths.

export const SECTORS = [
  "Consulting",
  "Energy & Utilities",
  "Finance & Banking",
  "Industry & Manufacturing",
  "Logistics & Supply Chain",
  "Retail & Consumer Goods",
  "Technology & Software",
  "Telecom",
  "Health",
  "Public Sector",
  "Other",
] as const;
export type Sector = (typeof SECTORS)[number];

export const CHANNELS = [
  "Company portal",
  "LinkedIn Easy Apply",
  "LinkedIn (external)",
  "Referral",
  "Career Fair",
  "Job board",
  "Spontaneous application",
  "Other",
] as const;
export type Channel = (typeof CHANNELS)[number];

export const JOB_TYPES = [
  "Summer internship",
  "Professional internship",
  "Trainee programme",
  "Full-time",
  "Dissertation in a company",
] as const;
export type JobType = (typeof JOB_TYPES)[number];

/**
 * Statuses a student can choose (R6). "no_response" is set by the system only (R5);
 * "draft" is only chosen on creation and left only through "Mark as sent" (US17).
 */
export const MANUAL_STATUSES = ["sent", "in_process", "interview", "offer", "rejected"] as const;
export type ManualStatus = (typeof MANUAL_STATUSES)[number];

/** Pipeline columns (SPEC §4). "closed" groups Rejected and No response. */
export const PIPELINE_COLUMNS = ["draft", "sent", "in_process", "interview", "offer", "closed"] as const;
export type PipelineColumn = (typeof PIPELINE_COLUMNS)[number];

/** New application form: "Sent" (default) or "Not sent yet (draft)" (US17-1). */
export const SEND_STATES = ["sent", "draft"] as const;
export type SendState = (typeof SEND_STATES)[number];

/** Status names shown in the UI (SPEC §4). */
export const STATUS_LABELS = {
  draft: "Draft",
  sent: "Sent",
  in_process: "In process",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
  no_response: "No response",
} as const satisfies Record<ManualStatus | "no_response" | "draft", string>;

/** Greenlight review document types, as shown in the UI (US19, US20). */
export const REVIEW_DOCUMENT_LABELS = {
  cv: "CV",
  cover_letter: "Cover letter",
  portfolio: "Portfolio",
} as const satisfies Record<"cv" | "cover_letter" | "portfolio", string>;

/** Greenlight review statuses, as shown in the UI (US20). Lower case: they follow the document name. */
export const REVIEW_STATUS_LABELS = {
  awaiting_upload: "awaiting upload",
  in_review: "in review",
  changes_requested: "changes requested",
  approved: "approved",
  cancelled: "cancelled",
} as const satisfies Record<"awaiting_upload" | "in_review" | "changes_requested" | "approved" | "cancelled", string>;
