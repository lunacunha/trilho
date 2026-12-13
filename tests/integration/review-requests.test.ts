// US19: requesting a document review, opening it in Greenlight, catching up (R15), and
// cancelling reviews when an application or account is deleted. Greenlight is the local fake.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db/client";
import * as s from "@/db/schema";
import { deleteAccount } from "@/lib/services/accounts";
import { deleteApplication } from "@/lib/services/applications";
import {
  AccessDeniedError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "@/lib/services/errors";
import { DISPLAY_NAME_MAX, getReviewAccessLink, listReviews, reconcileReview, requestReview } from "@/lib/services/reviews";
import { closedPortUrl, startFakeGreenlight, type FakeGreenlight } from "../fakes/greenlight";
import {
  createCompany,
  createUser,
  daysAgo,
  getApplicationRow,
  getReviewRequest,
  insertApplication,
  insertDraft,
  insertReviewRequest,
  resetDatabase,
  type TestUser,
} from "./helpers";

const API_KEY = "test-only-greenlight-key-not-real";

let fake: FakeGreenlight;
let ana: TestUser;
let bruno: TestUser;
let draftId: string;
let company: { id: string; name: string };

beforeEach(async () => {
  await resetDatabase();
  fake = await startFakeGreenlight({ apiKey: API_KEY });
  process.env.GREENLIGHT_API_URL = fake.url;
  process.env.GREENLIGHT_API_KEY = API_KEY;
  ana = await createUser({ name: "Student A (fictional)" });
  bruno = await createUser({ name: "Student B (fictional)" });
  company = await createCompany("Fictional Lumen Energy");
  draftId = (await insertDraft({ user: ana, company, deadline: "2027-01-15" })).id;
});

afterEach(async () => {
  await fake.close();
  vi.restoreAllMocks();
  delete process.env.GREENLIGHT_API_URL;
  delete process.env.GREENLIGHT_API_KEY;
});

const createRequests = () => fake.requests.filter((r) => r.method === "POST" && r.path === "/api/v1/review-requests");
const cancelRequests = () => fake.requests.filter((r) => r.path.endsWith("/cancel"));

/** Reviews Trilho stored for an application. */
const storedReviews = (applicationId: string) =>
  db.select().from(s.reviewRequest).where(eq(s.reviewRequest.applicationId, applicationId));

/** Points the client at a port where nothing listens: Greenlight is down. */
async function greenlightDown(): Promise<void> {
  process.env.GREENLIGHT_API_URL = await closedPortUrl();
}

describe("US19-1 — Own drafts only", () => {
  it("US19-1: the owner of a draft gets a review created in Greenlight and stored in Trilho", async () => {
    const { id } = await requestReview(ana, draftId, "cv");
    const row = await getReviewRequest(id);
    expect(row).toMatchObject({ applicationId: draftId, documentType: "cv", status: "awaiting_upload" });
    expect(createRequests()).toHaveLength(1);
  });

  it("US19-1: another student's draft → Not found, nothing sent to Greenlight", async () => {
    await expect(requestReview(bruno, draftId, "cv")).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.requests).toHaveLength(0);
  });

  it("US19-1: an unknown or malformed application id → Not found", async () => {
    await expect(requestReview(ana, "00000000-0000-4000-8000-000000000000", "cv")).rejects.toBeInstanceOf(NotFoundError);
    await expect(requestReview(ana, "not-a-uuid", "cv")).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.requests).toHaveLength(0);
  });

  it("US19-1: a sent application → rejected, nothing sent to Greenlight", async () => {
    const sent = await insertApplication({ user: ana, company, dateSent: daysAgo(3) });
    await expect(requestReview(ana, sent.id, "cv")).rejects.toBeInstanceOf(ValidationError);
    expect(fake.requests).toHaveLength(0);
  });

  it("US19-1: a career_service user → Access denied", async () => {
    const staff = await createUser({ role: "career_service" });
    await expect(requestReview(staff, draftId, "cv")).rejects.toBeInstanceOf(AccessDeniedError);
    expect(fake.requests).toHaveLength(0);
  });

  it("US19-1: an unknown document type → rejected", async () => {
    // @ts-expect-error: the service also checks input that skipped the type system
    await expect(requestReview(ana, draftId, "diploma")).rejects.toBeInstanceOf(ValidationError);
    expect(fake.requests).toHaveLength(0);
  });
});

describe("US19-2 — One active review per document", () => {
  it("US19-2: a second request for the same document → conflict, nothing sent to Greenlight", async () => {
    await requestReview(ana, draftId, "cv");
    const error = await requestReview(ana, draftId, "cv").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).message).toBe("A review of this document is already in progress.");
    expect(createRequests()).toHaveLength(1);
  });

  it("US19-2: another document type of the same draft is allowed", async () => {
    await requestReview(ana, draftId, "cv");
    await requestReview(ana, draftId, "cover_letter");
    expect(createRequests()).toHaveLength(2);
  });

  it("US19-2: allowed again once the previous review is approved or cancelled", async () => {
    await insertReviewRequest(draftId, { documentType: "cv", status: "approved", approvedVersion: 1 });
    await insertReviewRequest(draftId, { documentType: "cv", status: "cancelled" });
    await expect(requestReview(ana, draftId, "cv")).resolves.toHaveProperty("id");
  });

  it("US19-2: Greenlight answers 409 → conflict, nothing stored", async () => {
    fake.failNext("409");
    await expect(requestReview(ana, draftId, "cv")).rejects.toBeInstanceOf(ConflictError);
    expect(fake.reviews.size).toBe(0);
    expect(await storedReviews(draftId)).toHaveLength(0);
  });
});

describe("US19-3 — What is stored", () => {
  it("US19-3: Greenlight's id and returned state are stored, last applied sequence = returned sequence", async () => {
    const { id } = await requestReview(ana, draftId, "cover_letter");
    const [remote] = [...fake.reviews.values()];
    expect(await getReviewRequest(id)).toMatchObject({
      greenlightId: remote.id,
      documentType: "cover_letter",
      status: "awaiting_upload",
      currentStep: null,
      currentStepName: null,
      totalSteps: 3,
      latestVersion: null,
      approvedVersion: null,
      lastSequence: 0,
    });
  });

  it("US19-3: store fails after Greenlight created it → cancelled in Greenlight, conflict shown, nothing stored", async () => {
    // An active CV review appears in Trilho while Greenlight is creating ours: the insert hits the unique index
    fake.onRequest(async (request) => {
      if (request.path === "/api/v1/review-requests") {
        await insertReviewRequest(draftId, { documentType: "cv", status: "awaiting_upload" });
      }
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(requestReview(ana, draftId, "cv")).rejects.toBeInstanceOf(ConflictError);
    const [remote] = [...fake.reviews.values()];
    expect(remote.status).toBe("cancelled");
    expect(cancelRequests()).toHaveLength(1);
    // Only the row that appeared meanwhile: ours was never stored
    expect((await storedReviews(draftId)).map((r) => r.greenlightId)).not.toContain(remote.id);
  });

  it("US19-3: a response for another application → unavailable, cancelled in Greenlight, nothing stored", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // The hook sees the body the fake is about to handle: Greenlight then stores and echoes another id
    fake.onRequest((request) => {
      if (request.path === "/api/v1/review-requests") {
        (request.body as { externalApplicationId: string }).externalApplicationId = "another-application";
      }
    });

    await expect(requestReview(ana, draftId, "cv")).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(cancelRequests()).toHaveLength(1);
    expect([...fake.reviews.values()][0].status).toBe("cancelled");
    expect(await storedReviews(draftId)).toHaveLength(0);
    expect(error).toHaveBeenCalled();
  });
});

describe("US19-4 — Privacy: only what the contract lists", () => {
  it("US19-4: sends the job and externalUserId = user id, displayName = account name; no email", async () => {
    await requestReview(ana, draftId, "cv");
    const [request] = createRequests();
    expect(request.body).toEqual({
      externalApplicationId: draftId,
      documentType: "cv",
      job: { company: "Fictional Lumen Energy", role: "Operations Trainee", jobType: "Trainee programme", deadline: "2027-01-15" },
      student: { externalUserId: ana.id, displayName: "Student A (fictional)" },
    });
    expect(JSON.stringify(request.body)).not.toContain(ana.email);
    expect(JSON.stringify(request.body)).not.toContain("@");
  });

  it("US19-4: a draft without a deadline sends no deadline", async () => {
    const noDeadline = await insertDraft({ user: ana, company });
    await requestReview(ana, noDeadline.id, "cv");
    expect((createRequests()[0].body as { job: object }).job).not.toHaveProperty("deadline");
  });

  it("US19-4: an account name over 200 characters is cut to 200 (contract maxLength); 200 is sent whole", async () => {
    const longName = `Student ${"Fictional ".repeat(30)}`.trim(); // 307 characters
    const long = await createUser({ name: longName });
    const exact = await createUser({ name: "é".repeat(DISPLAY_NAME_MAX) });
    await requestReview(long, (await insertDraft({ user: long, company })).id, "cv");
    await requestReview(exact, (await insertDraft({ user: exact, company })).id, "cv");

    const names = createRequests().map((r) => (r.body as { student: { displayName: string } }).student.displayName);
    expect(names[0]).toBe(longName.slice(0, 200));
    expect(names[0]).toHaveLength(200);
    expect(names[1]).toBe("é".repeat(200));
  });

  it("US19-4: the cut counts characters, so an emoji at the limit is never split", async () => {
    const name = `${"a".repeat(199)}😀😀`; // 201 characters, 203 UTF-16 units
    const student = await createUser({ name });
    await requestReview(student, (await insertDraft({ user: student, company })).id, "cv");
    const sent = (createRequests()[0].body as { student: { displayName: string } }).student.displayName;
    expect(sent).toBe(`${"a".repeat(199)}😀`);
    expect(Array.from(sent)).toHaveLength(200);
  });
});

describe("US20-3 — The reviews of an application", () => {
  it("US20-3: the owner gets the stored reviews, newest first, without Greenlight's id; Greenlight is not called", async () => {
    const older = await insertReviewRequest(draftId, { status: "approved", approvedVersion: 1, createdAt: new Date("2026-12-01T10:00:00Z") });
    const newer = await insertReviewRequest(draftId, {
      documentType: "cover_letter",
      currentStep: 2,
      currentStepName: "Career Service review",
      createdAt: new Date("2026-12-05T10:00:00Z"),
    });

    const reviews = await listReviews(ana, draftId);
    expect(reviews.map((r) => r.id)).toEqual([newer.id, older.id]);
    expect(reviews[0]).toEqual({
      id: newer.id,
      documentType: "cover_letter",
      status: "in_review",
      currentStep: 2,
      totalSteps: 3,
      currentStepName: "Career Service review",
      latestVersion: 1,
      approvedVersion: null,
    });
    expect(JSON.stringify(reviews)).not.toContain(older.greenlightId);
    expect(fake.requests).toHaveLength(0);
  });

  it("US20-3: an application without reviews → empty list", async () => {
    expect(await listReviews(ana, draftId)).toEqual([]);
  });

  it("US20-3: another student's application, a missing or a malformed id → Not found", async () => {
    await insertReviewRequest(draftId);
    await expect(listReviews(bruno, draftId)).rejects.toThrow(NotFoundError);
    await expect(listReviews(ana, "00000000-0000-4000-8000-000000000000")).rejects.toThrow(NotFoundError);
    await expect(listReviews(ana, "not-a-uuid")).rejects.toThrow(NotFoundError);
  });

  it("US20-3: a career_service user → Access denied", async () => {
    const staff = await createUser({ role: "career_service" });
    await expect(listReviews(staff, draftId)).rejects.toThrow(AccessDeniedError);
  });

  it("US20-6: a sent application still lists its reviews", async () => {
    const sent = await insertApplication({ user: ana, company, dateSent: daysAgo(3) });
    await insertReviewRequest(sent.id, { status: "approved", approvedVersion: 1 });
    expect((await listReviews(ana, sent.id)).map((r) => r.status)).toEqual(["approved"]);
  });
});

describe("US19-5 — Open in Greenlight", () => {
  it("US19-5: the owner gets a fresh link each time", async () => {
    const { id } = await requestReview(ana, draftId, "cv");
    const first = await getReviewAccessLink(ana, id);
    const second = await getReviewAccessLink(ana, id);
    expect(first.url).toContain(fake.url);
    expect(Date.parse(first.expiresAt)).toBeGreaterThan(Date.now());
    expect(second.url).not.toBe(first.url);
  });

  it("US19-5: another student's review → Not found, nothing sent", async () => {
    const { id } = await requestReview(ana, draftId, "cv");
    await expect(getReviewAccessLink(bruno, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getReviewAccessLink(ana, "not-a-uuid")).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.requests.filter((r) => r.path.endsWith("/access-links"))).toHaveLength(0);
  });

  it("US19-5: a cancelled review → conflict, no link requested", async () => {
    const review = await insertReviewRequest(draftId, { status: "cancelled" });
    await expect(getReviewAccessLink(ana, review.id)).rejects.toBeInstanceOf(ConflictError);
    expect(fake.requests).toHaveLength(0);
  });

  it("US19-5: an approved review still gets a link (read-only in the portal)", async () => {
    const { id } = await requestReview(ana, draftId, "cv");
    fake.reviews.get((await getReviewRequest(id)).greenlightId)!.status = "approved";
    await expect(getReviewAccessLink(ana, id)).resolves.toHaveProperty("url");
  });

  it("US19-5/US19-6: Greenlight down → unavailable message, URL never logged", async () => {
    const { id } = await requestReview(ana, draftId, "cv");
    await greenlightDown();
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = await getReviewAccessLink(ana, id).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableError);
    expect((error as Error).message).toBe("The review service is unavailable. Try again in a few minutes.");
    expect(logs).toHaveBeenCalled();
  });
});

describe("US19-6 — Greenlight unavailable", () => {
  it("US19-6: Greenlight down → unavailable message, nothing stored", async () => {
    await greenlightDown();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const error = await requestReview(ana, draftId, "cv").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableError);
    expect((error as Error).message).toBe("The review service is unavailable. Try again in a few minutes.");
    await expect(requestReview(ana, draftId, "cv")).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(await storedReviews(draftId)).toHaveLength(0);
  });

  it("US19-6: 500 then success → the review is created once (retry with the same key)", async () => {
    fake.failNext("500");
    await requestReview(ana, draftId, "cv");
    expect(createRequests()).toHaveLength(2);
    expect(fake.reviews.size).toBe(1);
    expect(await storedReviews(draftId)).toHaveLength(1);
  });

  it("US19-6: a malformed response → unavailable, nothing stored", async () => {
    fake.failNext("malformed");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(requestReview(ana, draftId, "cv")).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(await storedReviews(draftId)).toHaveLength(0);
  });

  it("US19-6: Greenlight rejects (401) → unavailable for the student, detail only in the logs", async () => {
    fake.failNext("401");
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(requestReview(ana, draftId, "cv")).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(String(logs.mock.calls.flat().join(" "))).toContain("401");
    expect(String(logs.mock.calls.flat().join(" "))).not.toContain(API_KEY);
  });
});

describe("US19-7 — Catch up with Greenlight (R15)", () => {
  async function remoteOf(id: string) {
    return fake.reviews.get((await getReviewRequest(id)).greenlightId)!;
  }

  it("US19-7: a newer state in Greenlight is applied, last applied sequence follows", async () => {
    const { id } = await requestReview(ana, draftId, "cv");
    const remote = await remoteOf(id);
    Object.assign(remote, { status: "changes_requested", currentStep: 2, currentStepName: "Career Service review", latestVersion: 1, sequence: 3 });

    expect(await reconcileReview(ana, id)).toEqual({ outcome: "applied" });
    expect(await getReviewRequest(id)).toMatchObject({
      status: "changes_requested",
      currentStep: 2,
      currentStepName: "Career Service review",
      latestVersion: 1,
      lastSequence: 3,
    });
  });

  it("US19-7: an equal or older sequence changes nothing", async () => {
    const review = await insertReviewRequest(draftId, { lastSequence: 3 });
    fake.reviews.set(review.greenlightId, {
      id: review.greenlightId,
      externalApplicationId: draftId,
      documentType: "cv",
      status: "cancelled",
      currentStep: 1,
      totalSteps: 3,
      currentStepName: "Peer review",
      latestVersion: 1,
      approvedVersion: null,
      createdAt: "2026-12-14T10:00:00Z",
      updatedAt: "2026-12-14T10:00:00Z",
      sequence: 3,
      job: {},
      student: {},
    });
    expect(await reconcileReview(ana, review.id)).toEqual({ outcome: "unchanged" });
    expect((await getReviewRequest(review.id)).status).toBe("in_review");
  });

  it("US19-7: a terminal review is not read again", async () => {
    const review = await insertReviewRequest(draftId, { status: "approved", approvedVersion: 1 });
    expect(await reconcileReview(ana, review.id)).toEqual({ outcome: "unchanged" });
    expect(fake.requests).toHaveLength(0);
  });

  it("US19-7: Greenlight down → stored state unchanged, no error thrown", async () => {
    const review = await insertReviewRequest(draftId);
    await greenlightDown();
    const logs = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await reconcileReview(ana, review.id)).toEqual({ outcome: "unchanged" });
    expect(await getReviewRequest(review.id)).toEqual(review);
    expect(logs).toHaveBeenCalled();
  });

  it("US19-7: another student's review → Not found", async () => {
    const review = await insertReviewRequest(draftId);
    await expect(reconcileReview(bruno, review.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.requests).toHaveLength(0);
  });
});

describe("US19-8 — Delete cancels reviews (decision 056)", () => {
  it("US19-8: deleting a draft cancels its active reviews in Greenlight, then deletes it", async () => {
    const cv = await requestReview(ana, draftId, "cv");
    await requestReview(ana, draftId, "cover_letter");
    const cvGreenlightId = (await getReviewRequest(cv.id)).greenlightId;

    await deleteApplication(ana, draftId);

    expect(cancelRequests()).toHaveLength(2);
    expect(fake.reviews.get(cvGreenlightId)!.status).toBe("cancelled");
    expect(await getApplicationRow(draftId)).toBeUndefined();
    expect(await getReviewRequest(cv.id)).toBeUndefined();
  });

  it("US19-8: terminal reviews are not cancelled again", async () => {
    await insertReviewRequest(draftId, { status: "approved", approvedVersion: 1 });
    await deleteApplication(ana, draftId);
    expect(cancelRequests()).toHaveLength(0);
    expect(await getApplicationRow(draftId)).toBeUndefined();
  });

  it("US19-8: Greenlight down → the application is still deleted and the Greenlight id is logged", async () => {
    const review = await insertReviewRequest(draftId);
    await greenlightDown();
    const logs = vi.spyOn(console, "warn").mockImplementation(() => {});

    await deleteApplication(ana, draftId);

    expect(await getApplicationRow(draftId)).toBeUndefined();
    expect(logs.mock.calls.flat().join(" ")).toContain(review.greenlightId);
  });

  it("US19-8: another student cannot trigger a cancel by deleting someone else's application", async () => {
    await requestReview(ana, draftId, "cv");
    await expect(deleteApplication(bruno, draftId)).rejects.toBeInstanceOf(NotFoundError);
    expect(cancelRequests()).toHaveLength(0);
  });

  it("US19-8: deleting the account cancels the active reviews of all its applications", async () => {
    const other = await insertDraft({ user: ana, company, roleTitle: "Data Analyst" });
    await requestReview(ana, draftId, "cv");
    await requestReview(ana, other.id, "portfolio");
    const brunoDraft = await insertDraft({ user: bruno, company });
    await requestReview(bruno, brunoDraft.id, "cv");

    await deleteAccount(ana);

    expect(cancelRequests()).toHaveLength(2);
    const statuses = [...fake.reviews.values()].map((r) => [r.externalApplicationId, r.status]);
    expect(statuses).toContainEqual([brunoDraft.id, "awaiting_upload"]);
    expect(await getApplicationRow(draftId)).toBeUndefined();
  });

  it("US19-8: Greenlight down → the account is still deleted and the Greenlight ids are logged", async () => {
    const review = await insertReviewRequest(draftId);
    await greenlightDown();
    const logs = vi.spyOn(console, "warn").mockImplementation(() => {});

    await deleteAccount(ana);

    expect(await getApplicationRow(draftId)).toBeUndefined();
    expect(logs.mock.calls.flat().join(" ")).toContain(review.greenlightId);
  });
});
