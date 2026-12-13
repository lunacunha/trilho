import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db/client";
import * as s from "@/db/schema";
import {
  changeStatus,
  createApplication,
  deleteApplication,
  getApplication,
  getPipeline,
  markAsSent,
  updateApplication,
} from "@/lib/services/applications";
import { getCompanyPage } from "@/lib/services/companies";
import { getDashboard } from "@/lib/services/dashboard";
import { lisbonToday } from "@/lib/rules/dates";
import { AccessDeniedError, NotFoundError, ValidationError } from "@/lib/services/errors";
import type { ApplicationInput } from "@/lib/validation";
import {
  createCompany,
  createUser,
  daysAgo,
  getApplicationRow,
  getEvents,
  getReminders,
  getStatusChanges,
  insertApplication,
  insertDraft,
  insertRepliedApplications,
  resetDatabase,
  TODAY,
  type TestUser,
} from "./helpers";

const fields = {
  company: "Lumen Energy",
  roleTitle: "Operations Trainee",
  sector: "Energy & Utilities",
  channel: "Career Fair",
  jobType: "Trainee programme",
} as const;

const draftInput = (deadline: string | null = null): ApplicationInput => ({ ...fields, sendState: "draft", deadline });

describe("US17 — Save an application as a draft", () => {
  let ana: TestUser;
  let other: TestUser;
  let ferro: { id: string; name: string };

  beforeEach(async () => {
    await resetDatabase();
    ana = await createUser();
    other = await createUser();
    ferro = await createCompany("Ferro Industrial");
  });

  describe("US17-1 — Create a draft", () => {
    it("US17-1: a draft is saved with status Draft, no date sent and no status change", async () => {
      const { id } = await createApplication(ana, draftInput(), { today: TODAY, formSessionId: "form-1" });
      const row = await getApplicationRow(id);
      expect(row).toMatchObject({ userId: ana.id, currentStatus: "draft", dateSent: null, deadline: null });
      expect(await getStatusChanges(id)).toEqual([]);
    });

    it("US17-1: application_created is still recorded for a draft (SPEC §9, M1/M2)", async () => {
      const { id } = await createApplication(ana, draftInput(), { today: TODAY, formSessionId: "form-1" });
      const events = await getEvents("application_created");
      expect(events.map((e) => e.properties)).toEqual([{ application_id: id, form_session_id: "form-1" }]);
    });

    it("US17-1: without a choice, the application is created as Sent (the default)", async () => {
      const { id } = await createApplication(ana, { ...fields, dateSent: TODAY }, { today: TODAY });
      expect((await getApplicationRow(id)).currentStatus).toBe("sent");
      expect(await getStatusChanges(id)).toHaveLength(1);
    });

    it("US17-1: the database rejects a draft with a date sent, and a sent application without one", async () => {
      const draft = await insertDraft({ user: ana, company: ferro });
      await expect(
        db.update(s.application).set({ dateSent: TODAY }).where(eq(s.application.id, draft.id)),
      ).rejects.toThrow();
      const sent = await insertApplication({ user: ana, company: ferro, dateSent: TODAY });
      await expect(
        db.update(s.application).set({ dateSent: null }).where(eq(s.application.id, sent.id)),
      ).rejects.toThrow();
    });

    it("US17-1: a career_service user cannot create a draft", async () => {
      const careers = await createUser({ role: "career_service" });
      await expect(createApplication(careers, draftInput(), { today: TODAY })).rejects.toThrow(AccessDeniedError);
    });
  });

  describe("US17-2 — Draft column", () => {
    it("US17-2: the pipeline has a Draft column, first, with its cards and count", async () => {
      const older = await insertDraft({ user: ana, company: ferro, createdOn: daysAgo(3) });
      const newer = await insertDraft({ user: ana, company: ferro, createdOn: daysAgo(1) });
      await insertApplication({ user: ana, company: ferro, dateSent: daysAgo(2) });

      const { columns } = await getPipeline(ana, TODAY);
      expect(Object.keys(columns)).toEqual(["draft", "sent", "in_process", "interview", "offer", "closed"]);
      // Newest draft first (drafts have no date sent, so they are ordered by creation)
      expect(columns.draft.map((c) => c.id)).toEqual([newer.id, older.id]);
      expect(columns.sent).toHaveLength(1);
    });

    it("US17-2: a draft card has no days since sent and no reminder", async () => {
      await insertDraft({ user: ana, company: ferro, deadline: "2026-12-01" });
      const [card] = (await getPipeline(ana, TODAY)).columns.draft;
      expect(card).toMatchObject({
        companyName: "Ferro Industrial",
        status: "draft",
        daysSinceSent: null,
        deadline: "2026-12-01",
        reminder: null,
      });
    });

    it("US17-2: another student's drafts never appear (US03-3)", async () => {
      await insertDraft({ user: other, company: ferro });
      expect((await getPipeline(ana, TODAY)).columns.draft).toEqual([]);
    });
  });

  describe("US17-3 — Mark as sent", () => {
    it("US17-3: sets status Sent and the date sent, and records the Sent change in the history", async () => {
      const { id } = await insertDraft({ user: ana, company: ferro, createdOn: daysAgo(5) });
      await markAsSent(ana, id, { dateSent: daysAgo(2) }, TODAY);

      expect(await getApplicationRow(id)).toMatchObject({ currentStatus: "sent", dateSent: daysAgo(2) });
      const changes = await getStatusChanges(id);
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({ status: "sent", changedOn: daysAgo(2), isAutomatic: false });

      const detail = await getApplication(ana, id);
      expect(detail.history).toEqual([{ status: "sent", changedOn: daysAgo(2), isAutomatic: false, daysAfterSent: 0 }]);
      const { columns } = await getPipeline(ana, TODAY);
      expect(columns.draft).toEqual([]);
      expect(columns.sent.map((c) => [c.id, c.daysSinceSent])).toEqual([[id, 2]]);
    });

    it("US17-3: a date in the future is rejected and nothing changes", async () => {
      const { id } = await insertDraft({ user: ana, company: ferro });
      await expect(markAsSent(ana, id, { dateSent: "2026-11-16" }, TODAY)).rejects.toThrow(ValidationError);
      expect((await getApplicationRow(id)).currentStatus).toBe("draft");
      expect(await getStatusChanges(id)).toEqual([]);
    });

    it("US17-3: an application that was already sent cannot be marked as sent again", async () => {
      const { id } = await insertDraft({ user: ana, company: ferro });
      await markAsSent(ana, id, { dateSent: TODAY }, TODAY);
      await expect(markAsSent(ana, id, { dateSent: TODAY }, TODAY)).rejects.toThrow(ValidationError);
      expect(await getStatusChanges(id)).toHaveLength(1);
    });

    it("US17-3: another student's draft → Not found, and it stays a draft", async () => {
      const { id } = await insertDraft({ user: ana, company: ferro });
      await expect(markAsSent(other, id, { dateSent: TODAY }, TODAY)).rejects.toThrow(NotFoundError);
      expect((await getApplicationRow(id)).currentStatus).toBe("draft");
    });

    it("US17-3: the status change form cannot move a draft (only 'Mark as sent')", async () => {
      const { id } = await insertDraft({ user: ana, company: ferro });
      await expect(changeStatus(ana, id, { status: "sent", changedOn: TODAY }, TODAY)).rejects.toThrow(
        "Mark the application as sent first",
      );
      await expect(changeStatus(ana, id, { status: "interview", changedOn: TODAY }, TODAY)).rejects.toThrow(
        ValidationError,
      );
      expect(await getStatusChanges(id)).toEqual([]);
    });

    it("US17-3: the detail page of a draft has no date sent and an empty history", async () => {
      const { id } = await insertDraft({ user: ana, company: ferro, deadline: "2026-12-01" });
      const detail = await getApplication(ana, id);
      expect(detail).toMatchObject({ currentStatus: "draft", dateSent: null, deadline: "2026-12-01", history: [] });
    });

    it("US17-3: a draft can be deleted (US04-5)", async () => {
      const { id } = await insertDraft({ user: ana, company: ferro });
      await deleteApplication(ana, id);
      expect(await getApplicationRow(id)).toBeUndefined();
    });
  });

  describe("US17-5 — Deadline", () => {
    it("US17-5: the deadline typed on a draft is stored", async () => {
      const { id } = await createApplication(ana, draftInput("2026-12-20"), { today: TODAY });
      expect((await getApplicationRow(id)).deadline).toBe("2026-12-20");
    });

    it("US17-5: editing a draft changes its fields and deadline, keeps it a draft, creates no status change", async () => {
      const { id } = await insertDraft({ user: ana, company: ferro });
      await updateApplication(ana, id, { ...draftInput("2026-12-24"), roleTitle: "Data Trainee" }, TODAY);
      expect(await getApplicationRow(id)).toMatchObject({
        currentStatus: "draft",
        dateSent: null,
        deadline: "2026-12-24",
        roleTitle: "Data Trainee",
      });
      expect(await getStatusChanges(id)).toEqual([]);
    });

    it("US17-5: the deadline is kept after the draft is marked as sent", async () => {
      const { id } = await insertDraft({ user: ana, company: ferro, deadline: "2026-12-01" });
      await markAsSent(ana, id, { dateSent: TODAY }, TODAY);
      expect((await getApplicationRow(id)).deadline).toBe("2026-12-01");
    });

    it("US17-3: editing cannot send a draft or turn a sent application back into a draft", async () => {
      const draft = await insertDraft({ user: ana, company: ferro });
      await expect(updateApplication(ana, draft.id, { ...fields, dateSent: TODAY }, TODAY)).rejects.toThrow(
        ValidationError,
      );
      const sent = await insertApplication({ user: ana, company: ferro, dateSent: TODAY });
      await expect(updateApplication(ana, sent.id, draftInput(), TODAY)).rejects.toThrow(ValidationError);
      expect((await getApplicationRow(draft.id)).currentStatus).toBe("draft");
      expect((await getApplicationRow(sent.id)).currentStatus).toBe("sent");
    });
  });

  describe("US17-4 — Drafts never enter a statistic", () => {
    it("US17-4 (R4): an old draft never gets a follow-up reminder", async () => {
      const { id } = await insertDraft({ user: ana, company: ferro, createdOn: daysAgo(30) });
      const [card] = (await getPipeline(ana, TODAY)).columns.draft;
      expect(card.reminder).toBeNull();
      expect(await getReminders(id)).toEqual([]);
      expect(await getEvents("reminder_triggered")).toEqual([]);
    });

    it("US17-4 (R5): a draft created 90 days ago never becomes No response", async () => {
      const { id } = await insertDraft({ user: ana, company: ferro, createdOn: daysAgo(90) });
      await getPipeline(ana, TODAY);
      expect((await getApplicationRow(id)).currentStatus).toBe("draft");
      expect(await getStatusChanges(id)).toEqual([]);
    });

    it("US17-4 (R3): drafts do not change a company's response time or its 'based on' count", async () => {
      const lumen = await createCompany("Lumen Energy");
      await insertRepliedApplications(other, lumen, [10, 12, 17, 20, 30]);
      for (let i = 0; i < 3; i++) await insertDraft({ user: other, company: lumen });
      const page = await getCompanyPage(ana, lumen.id);
      expect(page.statistic).toEqual({ label: "2–3 weeks", basedOn: 5 });
    });

    it("US17-4 (R3): 4 replied applications + drafts is still 'Not enough data yet'", async () => {
      const lumen = await createCompany("Lumen Energy");
      await insertRepliedApplications(other, lumen, [10, 12, 17, 20]);
      for (let i = 0; i < 3; i++) await insertDraft({ user: other, company: lumen });
      expect((await getCompanyPage(ana, lumen.id)).statistic).toBeNull();
    });

    describe("Career Service dashboard", () => {
      let careers: TestUser;
      beforeEach(async () => {
        careers = await createUser({ role: "career_service" });
      });

      it("US17-4 (R7/R8): drafts do not count as applications — 4 sent + 2 drafts stays hidden", async () => {
        const lumen = await createCompany("Lumen Energy");
        for (let i = 0; i < 4; i++) {
          await insertApplication({ user: other, company: lumen, dateSent: daysAgo(40), channel: "Referral" });
        }
        for (let i = 0; i < 2; i++) await insertDraft({ user: other, company: lumen, channel: "Referral" });
        const dashboard = await getDashboard(careers, TODAY);
        expect(dashboard.companies).toEqual([]);
        expect(dashboard.channels).toEqual([]);
      });

      it("US17-4 (R7): drafts are not in the reply-rate denominator", async () => {
        const lumen = await createCompany("Lumen Energy");
        await insertRepliedApplications(other, lumen, [10, 12, 17, 20, 30], { channel: "Referral" });
        for (let i = 0; i < 5; i++) await insertDraft({ user: other, company: lumen, channel: "Referral" });
        const dashboard = await getDashboard(careers, TODAY);
        expect(dashboard.companies).toEqual([{ name: "Lumen Energy", applications: 5, replyRate: 1 }]);
        expect(dashboard.channels).toEqual([{ name: "Referral", applications: 5, replyRate: 1 }]);
        expect(dashboard.medianDaysToFirstReply).toBe(17);
      });

      it("US17-4 (R9): creating a draft is not activity; marking it as sent is", async () => {
        // R9 uses action timestamps, and markAsSent stamps its change with the real clock,
        // so this test uses the real Lisbon today instead of the fixed TODAY.
        const now = lisbonToday(new Date());
        const student = await createUser({ consent: true });
        const { id } = await insertDraft({ user: student, company: ferro, createdAt: new Date() });
        expect((await getDashboard(careers, now)).activeStudents).toBe(0);

        await markAsSent(student, id, { dateSent: now }, now);
        expect((await getDashboard(careers, now)).activeStudents).toBe(1);
      });
    });
  });
});
