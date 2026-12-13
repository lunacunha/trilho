// Zod schemas for every server-side input (SPEC §10). Factories take "today" (and other
// context) as parameters because some checks depend on it.
import { z } from "zod";
import type { ApplicationStatus } from "../db/schema.ts";
import {
  CHANNELS,
  JOB_TYPES,
  MANUAL_STATUSES,
  SECTORS,
  type Channel,
  type JobType,
  type ManualStatus,
  type Sector,
} from "./fixed-lists.ts";
import { formatDisplayDate } from "./rules/dates.ts";
import { isAllowedEmailDomain } from "./rules/email-domain.ts";
import { checkStatusChange, type StatusChangeRejection } from "./rules/status-transition.ts";

export const EMAIL_DOMAIN_MESSAGE = "Use your University of Porto email (@up.pt or @fe.up.pt)";
export const DATE_SENT_FUTURE_MESSAGE = "Date sent cannot be in the future";

export type RegistrationInput = { name: string; email: string; password: string };

/** US01-1/2: name, email with domain exactly up.pt or fe.up.pt (any case), password ≥ 8. */
export function registrationSchema(): z.ZodType<RegistrationInput, unknown> {
  return z.object({
    name: z.string().trim().min(1, "Enter your name"),
    email: z
      .string()
      .trim()
      .min(1, "Enter your email")
      .pipe(z.email("Enter a valid email").refine(isAllowedEmailDomain, EMAIL_DOMAIN_MESSAGE)),
    password: z
      .string()
      .min(8, "Use at least 8 characters")
      .max(128, "Use at most 128 characters"),
  });
}

type ApplicationFields = {
  company: string;
  roleTitle: string;
  sector: Sector;
  channel: Channel;
  jobType: JobType;
};

/** A sent application (the default, US02): the date sent is required. */
export type SentApplicationInput = ApplicationFields & { sendState?: "sent"; dateSent: string };
/** A draft (US17-1): no date sent; an optional job deadline (US17-5). */
export type DraftApplicationInput = ApplicationFields & { sendState: "draft"; deadline?: string | null };
export type ApplicationInput = SentApplicationInput | DraftApplicationInput;

/** US02-3, US17-3: required, a valid date, not in the future. */
function dateSentField(today: string) {
  return z
    .string({ error: "Enter the date sent" })
    .min(1, "Enter the date sent")
    .pipe(z.iso.date({ error: "Enter a valid date" }))
    .refine((date) => date <= today, DATE_SENT_FUTURE_MESSAGE);
}

/**
 * US02-2/3/7, US17-1/5, §10: required fields, trimmed 1–120 chars, fixed lists.
 * `sendState` is "sent" when missing, so the 30-second flow of US02 is unchanged: a sent
 * application needs a date sent not in the future; a draft has none (a date sent posted
 * with a draft is dropped) and may have a deadline.
 */
export function applicationInputSchema(today: string): z.ZodType<ApplicationInput, unknown> {
  const text = (emptyMessage: string) =>
    z
      .string({ error: emptyMessage })
      .trim()
      .min(1, emptyMessage)
      .max(120, "Use at most 120 characters");
  const fields = {
    company: text("Enter the company"),
    roleTitle: text("Enter the role"),
    sector: z.enum(SECTORS, { error: "Choose a sector" }),
    channel: z.enum(CHANNELS, { error: "Choose a channel" }),
    jobType: z.enum(JOB_TYPES, { error: "Choose a job type" }),
  };
  const sent = z.object({ ...fields, sendState: z.literal("sent"), dateSent: dateSentField(today) });
  const draft = z.object({
    ...fields,
    sendState: z.literal("draft"),
    deadline: z.preprocess(
      (value) => (value === undefined || value === "" ? null : value),
      z.iso.date({ error: "Enter a valid date" }).nullable(),
    ),
  });
  return z.preprocess(
    (raw) =>
      raw !== null && typeof raw === "object" && "sendState" in raw && raw.sendState !== "" && raw.sendState !== undefined
        ? raw
        : { ...(raw as object), sendState: "sent" },
    z.discriminatedUnion("sendState", [sent, draft], { error: "Choose whether the application was sent" }),
  );
}

/** US17-3: "Mark as sent" — the date sent, pre-filled with today and editable. */
export function markAsSentSchema(today: string): z.ZodType<{ dateSent: string }, unknown> {
  return z.object({ dateSent: dateSentField(today) });
}

/** SPEC §9: the id generated when the new application form opens. */
export const formSessionIdSchema = z.uuid();

export type StatusChangeInput = { status: ManualStatus; changedOn: string };

export type StatusChangeContext = {
  currentStatus: ApplicationStatus;
  /** NULL only for a draft (US17). */
  dateSent: string | null;
  /** NULL only for a draft, which has no status changes (US17). */
  lastChangeOn: string | null;
  today: string;
};

export const MARK_AS_SENT_FIRST_MESSAGE = "Mark the application as sent first";

/** R6 rejection messages, shared by the form and the service. */
export function statusChangeMessage(reason: StatusChangeRejection, ctx: StatusChangeContext): string {
  // The date checks only run for sent applications, which always have both dates
  const date = (value: string | null) => (value === null ? "" : ` (${formatDisplayDate(value)})`);
  switch (reason) {
    case "not_manual":
      return "Choose a status";
    case "draft":
      return MARK_AS_SENT_FIRST_MESSAGE;
    case "same_status":
      return "The application is already in this status";
    case "future":
      return "Date cannot be in the future";
    case "before_date_sent":
      return `Date cannot be before the date sent${date(ctx.dateSent)}`;
    case "before_last_change":
      return `Date cannot be before the last status change${date(ctx.lastChangeOn)}`;
  }
}

/** US04-4: editing the date sent moves the initial "Sent" change, so it cannot pass the next one. */
export function dateSentAfterNextChangeMessage(nextChangeOn: string): string {
  return `Date sent cannot be after the next status change (${formatDisplayDate(nextChangeOn)})`;
}

/** US04-2/3, R6: manual status different from the current one; date checks of R6. */
export function statusChangeInputSchema(ctx: StatusChangeContext): z.ZodType<StatusChangeInput, unknown> {
  return z
    .object({
      status: z.enum(MANUAL_STATUSES, { error: "Choose a status" }),
      changedOn: z
        .string({ error: "Enter the date" })
        .min(1, "Enter the date")
        .pipe(z.iso.date({ error: "Enter a valid date" })),
    })
    .superRefine((input, issues) => {
      const check = checkStatusChange({
        from: ctx.currentStatus,
        to: input.status,
        changedOn: input.changedOn,
        dateSent: ctx.dateSent,
        lastChangeOn: ctx.lastChangeOn,
        today: ctx.today,
      });
      if (check.ok) return;
      const field = ["same_status", "not_manual", "draft"].includes(check.reason) ? "status" : "changedOn";
      issues.addIssue({ code: "custom", path: [field], message: statusChangeMessage(check.reason, ctx) });
    });
}

// ---------- Greenlight webhook (US18, contract `WebhookEvent`) ----------

const positiveInt = z.number().int().min(1);

/**
 * The body of `POST /api/v1/webhooks/greenlight`. `type` and `data.status` are any
 * non-empty string: the contract adds new values without a new version, and R14 ignores
 * the ones Trilho does not know (US18-6). Extra members are ignored.
 */
export const greenlightWebhookEventSchema = z.object({
  eventId: z.string().min(1),
  type: z.string().min(1),
  sequence: positiveInt,
  occurredAt: z.iso.datetime({ offset: true }),
  reviewRequestId: z.string().min(1),
  externalApplicationId: z.string().min(1),
  data: z.object({
    status: z.string().min(1),
    currentStep: positiveInt.nullable(),
    currentStepName: z.string().nullable(),
    totalSteps: positiveInt,
    version: positiveInt.nullable(),
  }),
});

export type GreenlightWebhookEvent = z.infer<typeof greenlightWebhookEventSchema>;
