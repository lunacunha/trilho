// Types shared by the services and their callers (Server Actions, pages).
import type { ApplicationStatus, UserRole } from "../../db/schema.ts";
import type { PipelineColumn } from "../fixed-lists.ts";
import type { ReviewSummary } from "../rules/review-summary.ts";
import type { ReminderReason } from "../rules/types.ts";

/** The logged-in user, read from the session by the entry layer. */
export type CurrentUser = { id: string; role: UserRole; consent: boolean | null };

export type HistoryEntry = {
  status: ApplicationStatus;
  changedOn: string;
  isAutomatic: boolean;
  /** Days since the date sent ("after N days", US04-1). */
  daysAfterSent: number;
};

export type ApplicationDetail = {
  id: string;
  company: { id: string; name: string };
  roleTitle: string;
  sector: string;
  channel: string;
  jobType: string;
  /** NULL for a draft (US17). */
  dateSent: string | null;
  /** Optional job deadline (US17-5). */
  deadline: string | null;
  currentStatus: ApplicationStatus;
  /** Chronological order. Empty for a draft (US17). */
  history: HistoryEntry[];
};

export type PipelineCard = {
  id: string;
  companyName: string;
  roleTitle: string;
  status: ApplicationStatus;
  /** R10. NULL for a draft, which has no date sent (US17-2). */
  daysSinceSent: number | null;
  /** Optional job deadline (US17-5). */
  deadline: string | null;
  reminder: { daysQuiet: number; reason: ReminderReason } | null;
  /** US20-7/8: drafts only (NULL for a sent application). */
  reviews: ReviewSummary | null;
};

export type Pipeline = { columns: Record<PipelineColumn, PipelineCard[]> };

export type CompanyPage = {
  id: string;
  name: string;
  statistic: { label: string; basedOn: number } | null;
};

export type DashboardRow = { name: string; applications: number; replyRate: number };

export type Dashboard = {
  activeStudents: number;
  /** null = fewer than 5 replied applications from consenting students (R3 minimum). */
  medianDaysToFirstReply: number | null;
  companies: DashboardRow[];
  channels: DashboardRow[];
};
