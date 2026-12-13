import { beforeEach, describe, expect, it } from "vitest";
import { changeStatus, convertToNoResponse, findNoResponseDue, getPipeline } from "@/lib/services/applications";
import { AccessDeniedError } from "@/lib/services/errors";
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
  insertReminder,
  insertReviewRequest,
  insertRepliedApplications,
  resetDatabase,
  TODAY,
  type TestUser,
} from "./helpers";

describe("US03 / US04-6/7 / US05 — Pipeline", () => {
  let ana: TestUser;
  let other: TestUser;
  let lumen: { id: string; name: string };
  let ferro: { id: string; name: string };

  beforeEach(async () => {
    await resetDatabase();
    ana = await createUser();
    other = await createUser();
    lumen = await createCompany("Lumen Energy"); // gets a statistic, median 17
    ferro = await createCompany("Ferro Industrial"); // no statistic
    await insertRepliedApplications(other, lumen, [10, 12, 17, 20, 30]);
  });

  it("US04-6: Sent with last change 1 Sep, loaded 15 Nov → No response dated 31 Oct (R5)", async () => {
    const { id } = await insertApplication({ user: ana, company: ferro, dateSent: "2026-09-01" });
    const pipeline = await getPipeline(ana, TODAY);

    expect(pipeline.columns.closed.map((c) => [c.id, c.status])).toEqual([[id, "no_response"]]);
    const changes = await getStatusChanges(id);
    expect(changes.at(-1)).toMatchObject({ status: "no_response", changedOn: "2026-10-31", isAutomatic: true });
    expect((await getApplicationRow(id)).currentStatus).toBe("no_response");
  });

  it("R5: a status change saved between reading and converting is never overwritten", async () => {
    const { id } = await insertApplication({ user: ana, company: ferro, dateSent: "2026-09-01" });
    const due = await findNoResponseDue(ana.id, TODAY);
    expect(due.map((d) => d.id)).toEqual([id]);

    // The student saves a reply while the pipeline load is between its read and its write
    await changeStatus(ana, id, { status: "in_process", changedOn: TODAY }, TODAY);
    await convertToNoResponse(due);

    expect((await getApplicationRow(id)).currentStatus).toBe("in_process");
    expect((await getStatusChanges(id)).map((c) => c.status)).toEqual(["sent", "in_process"]);
  });

  it("R5: Sent → In process → Sent saved meanwhile is not overwritten either", async () => {
    const { id } = await insertApplication({ user: ana, company: ferro, dateSent: "2026-09-01" });
    const due = await findNoResponseDue(ana.id, TODAY);

    await changeStatus(ana, id, { status: "in_process", changedOn: "2026-11-10" }, TODAY);
    await changeStatus(ana, id, { status: "sent", changedOn: TODAY }, TODAY);
    await convertToNoResponse(due);

    expect((await getApplicationRow(id)).currentStatus).toBe("sent");
    expect((await getStatusChanges(id)).map((c) => c.status)).toEqual(["sent", "in_process", "sent"]);
  });

  it("US04-6: R5 is applied once — loading twice records one automatic change", async () => {
    const { id } = await insertApplication({ user: ana, company: ferro, dateSent: "2026-09-01" });
    await getPipeline(ana, TODAY);
    await getPipeline(ana, TODAY);
    expect((await getStatusChanges(id)).filter((c) => c.isAutomatic)).toHaveLength(1);
  });

  it("US04-7: Interview since 1 Sep stays in Interview", async () => {
    const { id } = await insertApplication({
      user: ana,
      company: ferro,
      dateSent: "2026-08-20",
      then: [["interview", "2026-09-01"]],
    });
    const pipeline = await getPipeline(ana, TODAY);
    expect(pipeline.columns.interview.map((c) => c.id)).toEqual([id]);
    expect(await getStatusChanges(id)).toHaveLength(2);
  });

  it("US03-1: columns Sent (3), In process (2), Interview (1), Offer (1), Closed (2)", async () => {
    const recent = daysAgo(5);
    for (let i = 0; i < 3; i++) await insertApplication({ user: ana, company: ferro, dateSent: recent });
    for (let i = 0; i < 2; i++) {
      await insertApplication({ user: ana, company: ferro, dateSent: recent, then: [["in_process", daysAgo(2)]] });
    }
    await insertApplication({ user: ana, company: ferro, dateSent: recent, then: [["interview", daysAgo(2)]] });
    await insertApplication({ user: ana, company: ferro, dateSent: recent, then: [["offer", daysAgo(2)]] });
    await insertApplication({ user: ana, company: ferro, dateSent: recent, then: [["rejected", daysAgo(2)]] });
    await insertApplication({
      user: ana,
      company: ferro,
      dateSent: daysAgo(70),
      then: [["no_response", daysAgo(10), true]],
    });

    const { columns } = await getPipeline(ana, TODAY);
    expect({
      sent: columns.sent.length,
      in_process: columns.in_process.length,
      interview: columns.interview.length,
      offer: columns.offer.length,
      closed: columns.closed.length,
    }).toEqual({ sent: 3, in_process: 2, interview: 1, offer: 1, closed: 2 });
  });

  it("SPEC §3: a career_service user cannot load a pipeline", async () => {
    const careers = await createUser({ role: "career_service" });
    await expect(getPipeline(careers, TODAY)).rejects.toThrow(AccessDeniedError);
  });

  it("US04-6: In process with last change 60 days ago converts; Sent 59 days ago does not (R5)", async () => {
    const inProcess = await insertApplication({
      user: ana,
      company: ferro,
      dateSent: daysAgo(80),
      then: [["in_process", daysAgo(60)]],
    });
    const recent = await insertApplication({ user: ana, company: ferro, dateSent: daysAgo(59) });
    const { columns } = await getPipeline(ana, TODAY);
    expect(columns.closed.map((c) => c.id)).toEqual([inProcess.id]);
    expect(columns.sent.map((c) => c.id)).toEqual([recent.id]);
    expect((await getStatusChanges(inProcess.id)).at(-1)).toMatchObject({
      status: "no_response",
      changedOn: TODAY,
      isAutomatic: true,
    });
  });

  it("US03-4: a student with no applications gets six empty columns (Draft first, US17-2)", async () => {
    const { columns } = await getPipeline(ana, TODAY);
    expect(columns).toEqual({ draft: [], sent: [], in_process: [], interview: [], offer: [], closed: [] });
  });

  it("US03-2: each card has company, role and days since sent (R10); Closed cards say Rejected or No response", async () => {
    const sent = await insertApplication({ user: ana, company: lumen, dateSent: "2026-11-01", roleTitle: "Data Intern" });
    const rejected = await insertApplication({
      user: ana,
      company: ferro,
      dateSent: "2026-10-01",
      then: [["rejected", "2026-10-10"]],
    });
    const noResponse = await insertApplication({
      user: ana,
      company: ferro,
      dateSent: "2026-08-01",
      then: [["no_response", "2026-09-30", true]],
    });

    const { columns } = await getPipeline(ana, TODAY);
    expect(columns.sent.find((c) => c.id === sent.id)).toMatchObject({
      companyName: "Lumen Energy",
      roleTitle: "Data Intern",
      daysSinceSent: 14,
      status: "sent",
    });
    const closed = Object.fromEntries(columns.closed.map((c) => [c.id, c.status]));
    expect(closed).toEqual({ [rejected.id]: "rejected", [noResponse.id]: "no_response" });
  });

  it("US05-1: company median 17 days, Sent 17 days ago → reminder '17 days', reason company_median", async () => {
    const { id } = await insertApplication({ user: ana, company: lumen, dateSent: daysAgo(17) });
    const { columns } = await getPipeline(ana, TODAY);

    expect(columns.sent.find((c) => c.id === id)?.reminder).toEqual({ daysQuiet: 17, reason: "company_median" });
    expect(await getReminders(id)).toHaveLength(1);
    const events = await getEvents("reminder_triggered");
    expect(events).toHaveLength(1);
    expect(events[0].properties).toEqual({ application_id: id, reason: "company_median", threshold_days: 17 });
  });

  it("US05-2: same company, last change 16 days ago → no reminder", async () => {
    const { id } = await insertApplication({ user: ana, company: lumen, dateSent: daysAgo(16) });
    const { columns } = await getPipeline(ana, TODAY);
    expect(columns.sent.find((c) => c.id === id)?.reminder).toBeNull();
    expect(await getEvents("reminder_triggered")).toHaveLength(0);
  });

  it("US05-3: company without a statistic → reminder at 14 days, not at 13", async () => {
    const at14 = await insertApplication({ user: ana, company: ferro, dateSent: daysAgo(14) });
    const at13 = await insertApplication({ user: ana, company: ferro, dateSent: daysAgo(13) });
    const { columns } = await getPipeline(ana, TODAY);
    expect(columns.sent.find((c) => c.id === at14.id)?.reminder).toEqual({ daysQuiet: 14, reason: "fallback_14_days" });
    expect(columns.sent.find((c) => c.id === at13.id)?.reminder).toBeNull();
  });

  it("US05-4: Interview with no change for 30 days → no reminder", async () => {
    const { id } = await insertApplication({
      user: ana,
      company: ferro,
      dateSent: daysAgo(40),
      then: [["interview", daysAgo(30)]],
    });
    const { columns } = await getPipeline(ana, TODAY);
    expect(columns.interview.find((c) => c.id === id)?.reminder).toBeNull();
  });

  it("R12: a stored reminder with an outcome for the current quiet period stays hidden", async () => {
    const { id, statusChangeIds } = await insertApplication({ user: ana, company: ferro, dateSent: daysAgo(20) });
    await insertReminder({ applicationId: id, statusChangeId: statusChangeIds[0], outcome: "followup_done" });
    const { columns } = await getPipeline(ana, TODAY);
    expect(columns.sent.find((c) => c.id === id)?.reminder).toBeNull();
    expect(await getReminders(id)).toHaveLength(1);
    expect(await getEvents("reminder_triggered")).toHaveLength(0);
  });

  it("R12: a stored reminder without an outcome shows again with its stored reason, without a new event", async () => {
    const { id, statusChangeIds } = await insertApplication({ user: ana, company: ferro, dateSent: daysAgo(20) });
    await insertReminder({ applicationId: id, statusChangeId: statusChangeIds[0] });
    const { columns } = await getPipeline(ana, TODAY);
    expect(columns.sent.find((c) => c.id === id)?.reminder).toEqual({ daysQuiet: 20, reason: "fallback_14_days" });
    expect(await getEvents("reminder_triggered")).toHaveLength(0);
  });
});

describe("US20-7/8 — Review summary on draft cards", () => {
  let ana: TestUser;
  let company: { id: string; name: string };

  beforeEach(async () => {
    await resetDatabase();
    ana = await createUser();
    company = await createCompany("Fictional Douro Software");
  });

  const card = async (id: string) => {
    const { columns } = await getPipeline(ana, TODAY);
    return Object.values(columns).flat().find((c) => c.id === id);
  };
  const at = (day: number) => new Date(Date.UTC(2026, 10, day, 12));

  it("US20-7: a draft without reviews → empty summary, not ready to send", async () => {
    const draft = await insertDraft({ user: ana, company });
    expect((await card(draft.id))?.reviews).toEqual({ lines: [], readyToSend: false });
  });

  it("US20-7: CV in review at step 2 of 3 → one line with the step, not ready", async () => {
    const draft = await insertDraft({ user: ana, company });
    await insertReviewRequest(draft.id, { currentStep: 2 });
    expect((await card(draft.id))?.reviews).toEqual({
      lines: [{ documentType: "cv", status: "in_review", currentStep: 2, totalSteps: 3 }],
      readyToSend: false,
    });
  });

  it("US20-8: an approved CV and no active review → Ready to send", async () => {
    const draft = await insertDraft({ user: ana, company });
    await insertReviewRequest(draft.id, { status: "approved", currentStep: 3, approvedVersion: 2, latestVersion: 2 });
    expect((await card(draft.id))?.reviews).toEqual({
      lines: [{ documentType: "cv", status: "approved", currentStep: 3, totalSteps: 3 }],
      readyToSend: true,
    });
  });

  it("US20-8: an approved CV and an active cover letter → not ready", async () => {
    const draft = await insertDraft({ user: ana, company });
    await insertReviewRequest(draft.id, { status: "approved", approvedVersion: 1 });
    await insertReviewRequest(draft.id, { documentType: "cover_letter", status: "changes_requested" });
    const summary = (await card(draft.id))?.reviews;
    expect(summary?.lines.map((l) => [l.documentType, l.status])).toEqual([
      ["cv", "approved"],
      ["cover_letter", "changes_requested"],
    ]);
    expect(summary?.readyToSend).toBe(false);
  });

  it("US20-8: only cancelled reviews → no lines, not ready", async () => {
    const draft = await insertDraft({ user: ana, company });
    await insertReviewRequest(draft.id, { status: "cancelled", createdAt: at(1) });
    await insertReviewRequest(draft.id, { status: "cancelled", createdAt: at(2) });
    expect((await card(draft.id))?.reviews).toEqual({ lines: [], readyToSend: false });
  });

  it("US20-7: a CV approved, then a newer CV review cancelled → the approved one shows, ready", async () => {
    const draft = await insertDraft({ user: ana, company });
    await insertReviewRequest(draft.id, { status: "approved", approvedVersion: 1, createdAt: at(1) });
    await insertReviewRequest(draft.id, { status: "cancelled", createdAt: at(2) });
    const summary = (await card(draft.id))?.reviews;
    expect(summary?.lines.map((l) => l.status)).toEqual(["approved"]);
    expect(summary?.readyToSend).toBe(true);
  });

  it("US20-7: each draft gets its own summary; another student's reviews never show", async () => {
    const other = await createUser();
    const first = await insertDraft({ user: ana, company });
    const second = await insertDraft({ user: ana, company });
    const foreign = await insertDraft({ user: other, company });
    await insertReviewRequest(first.id, { status: "approved", approvedVersion: 1 });
    await insertReviewRequest(second.id, { documentType: "portfolio", status: "awaiting_upload", currentStep: null, latestVersion: null });
    await insertReviewRequest(foreign.id);

    const { columns } = await getPipeline(ana, TODAY);
    const byId = new Map(columns.draft.map((c) => [c.id, c.reviews]));
    expect(byId.get(first.id)?.readyToSend).toBe(true);
    expect(byId.get(second.id)?.lines).toEqual([
      { documentType: "portfolio", status: "awaiting_upload", currentStep: null, totalSteps: 3 },
    ]);
    expect(byId.has(foreign.id)).toBe(false);
  });

  it("US20-7: a sent application has no review summary (null), even with reviews", async () => {
    const sent = await insertApplication({ user: ana, company, dateSent: daysAgo(2) });
    await insertReviewRequest(sent.id, { status: "approved", approvedVersion: 1 });
    expect((await card(sent.id))?.reviews).toBeNull();
  });
});
