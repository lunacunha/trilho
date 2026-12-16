// US20: the review Server Actions (app/applications/[id]/review-actions.ts) map each service
// result to the message the student sees, and the access link never reaches the page.
// The services, the session and Next.js navigation are mocked: no database, no Greenlight.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConflictError, NotFoundError, ServiceUnavailableError, ValidationError } from "@/lib/services/errors";

const STUDENT = { id: "00000000-0000-4000-8000-000000000001", role: "student", consent: true };
const APPLICATION_ID = "00000000-0000-4000-8000-0000000000a1";
const REVIEW_ID = "00000000-0000-4000-8000-0000000000b1";
// A fictional portal link holding a secret token: it must never be returned, rendered or logged
const SECRET_URL = "https://greenlight.example.com/portal/r/rr_1?token=secret-token-never-shown";

const mocks = vi.hoisted(() => ({
  requestReview: vi.fn(),
  getReviewAccessLink: vi.fn(),
  reconcileReview: vi.fn(),
  refresh: vi.fn(),
  redirect: vi.fn((url: string): never => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { url });
  }),
  notFound: vi.fn((): never => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

// The real service module is loaded only for its messages: its database client is replaced
vi.mock("@/db/client", () => ({ db: {}, withTransaction: vi.fn() }));
vi.mock("@/lib/session", () => ({ requireArea: vi.fn(async () => STUDENT) }));
vi.mock("next/cache", () => ({ refresh: mocks.refresh }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));
vi.mock("@/lib/services/reviews", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/reviews")>()),
  requestReview: mocks.requestReview,
  getReviewAccessLink: mocks.getReviewAccessLink,
  reconcileReview: mocks.reconcileReview,
}));

const { requestReviewAction, openReviewAction, refreshReviewAction } = await import(
  "@/app/applications/[id]/review-actions"
);
const messages = await import("@/app/applications/[id]/review-messages");
const { ACTIVE_REVIEW_MESSAGE, CANCELLED_REVIEW_MESSAGE, NOT_A_DRAFT_MESSAGE, UNAVAILABLE_MESSAGE } = await import(
  "@/lib/services/reviews"
);
const { ReviewList } = await import("@/app/applications/[id]/review-list");

function form(documentType: string): FormData {
  const data = new FormData();
  data.set("documentType", documentType);
  return data;
}

let consoleCalls: unknown[][];

beforeEach(() => {
  consoleCalls = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      consoleCalls.push(args);
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  mocks.requestReview.mockReset();
  mocks.getReviewAccessLink.mockReset();
  mocks.reconcileReview.mockReset();
  mocks.refresh.mockClear();
  mocks.redirect.mockClear();
  mocks.notFound.mockClear();
});

describe("US20-1/2 — Request review", () => {
  it("US20-1: success → the service gets the user, application and document; 'Review requested.' and a refresh", async () => {
    mocks.requestReview.mockResolvedValue({ id: REVIEW_ID });
    const state = await requestReviewAction(APPLICATION_ID, {}, form("cv"));
    expect(mocks.requestReview).toHaveBeenCalledWith(STUDENT, APPLICATION_ID, "cv");
    expect(state).toEqual({ status: messages.REVIEW_REQUESTED_MESSAGE, submitId: 1 });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("US20-2: an active review of this document (conflict) → the US19-2 message, no refresh", async () => {
    mocks.requestReview.mockRejectedValue(new ConflictError(ACTIVE_REVIEW_MESSAGE));
    const state = await requestReviewAction(APPLICATION_ID, {}, form("cv"));
    expect(state).toEqual({ error: ACTIVE_REVIEW_MESSAGE, submitId: 1 });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("US20-2: Greenlight unavailable → the US19-6 message", async () => {
    mocks.requestReview.mockRejectedValue(new ServiceUnavailableError(UNAVAILABLE_MESSAGE));
    const state = await requestReviewAction(APPLICATION_ID, { submitId: 4 }, form("cover_letter"));
    expect(state).toEqual({ error: UNAVAILABLE_MESSAGE, submitId: 5 });
  });

  it("US20-2: the application is no longer a draft → the US19-1 message", async () => {
    mocks.requestReview.mockRejectedValue(new ValidationError("application", NOT_A_DRAFT_MESSAGE));
    expect(await requestReviewAction(APPLICATION_ID, {}, form("cv"))).toEqual({ error: NOT_A_DRAFT_MESSAGE, submitId: 1 });
  });

  it("US20-2: no document chosen → the service's validation message", async () => {
    mocks.requestReview.mockRejectedValue(new ValidationError("documentType", "Choose a CV, cover letter or portfolio."));
    const state = await requestReviewAction(APPLICATION_ID, {}, form(""));
    expect(mocks.requestReview).toHaveBeenCalledWith(STUDENT, APPLICATION_ID, "");
    expect(state.error).toBe("Choose a CV, cover letter or portfolio.");
  });

  it("US20-2: another student's or a missing application → Not found page", async () => {
    mocks.requestReview.mockRejectedValue(new NotFoundError());
    await expect(requestReviewAction(APPLICATION_ID, {}, form("cv"))).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("US20-2: an unexpected error → a generic message; details only in the server log", async () => {
    mocks.requestReview.mockRejectedValue(new Error("connection terminated unexpectedly"));
    const state = await requestReviewAction(APPLICATION_ID, {}, form("cv"));
    expect(state).toEqual({ error: messages.REQUEST_FAILED_MESSAGE, submitId: 1 });
    expect(JSON.stringify(consoleCalls)).toContain("connection terminated unexpectedly");
  });
});

describe("US20-4 — View comments in Greenlight", () => {
  it("US20-4: success → redirects to the link made at click time; the URL is never returned or logged", async () => {
    mocks.getReviewAccessLink.mockResolvedValue({ url: SECRET_URL, expiresAt: "2026-12-13T10:15:00Z" });
    const result = await openReviewAction(REVIEW_ID, {}).then(
      (state) => ({ state, thrown: null }),
      (thrown: unknown) => ({ state: null, thrown }),
    );
    expect(mocks.getReviewAccessLink).toHaveBeenCalledWith(STUDENT, REVIEW_ID);
    expect(mocks.redirect).toHaveBeenCalledWith(SECRET_URL);
    expect(result.state).toBeNull(); // nothing is returned to the page: the browser is redirected
    expect(JSON.stringify(consoleCalls)).not.toContain("secret-token");
  });

  it("US20-4: a cancelled review (conflict) → 'This review was cancelled.', no redirect", async () => {
    mocks.getReviewAccessLink.mockRejectedValue(new ConflictError(CANCELLED_REVIEW_MESSAGE));
    expect(await openReviewAction(REVIEW_ID, {})).toEqual({ error: CANCELLED_REVIEW_MESSAGE, submitId: 1 });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("US20-4: Greenlight unavailable → the US19-6 message, no redirect", async () => {
    mocks.getReviewAccessLink.mockRejectedValue(new ServiceUnavailableError(UNAVAILABLE_MESSAGE));
    expect(await openReviewAction(REVIEW_ID, {})).toEqual({ error: UNAVAILABLE_MESSAGE, submitId: 1 });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("US20-4: another student's review → Not found page", async () => {
    mocks.getReviewAccessLink.mockRejectedValue(new NotFoundError());
    await expect(openReviewAction(REVIEW_ID, {})).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("US20-4: an unexpected error → a generic message", async () => {
    mocks.getReviewAccessLink.mockRejectedValue(new Error("boom"));
    expect(await openReviewAction(REVIEW_ID, {})).toEqual({ error: messages.OPEN_FAILED_MESSAGE, submitId: 1 });
  });

  it("US20-4: the rendered review list has no link to Greenlight; the access-link service is not called on render", () => {
    const html = renderToStaticMarkup(
      createElement(ReviewList, {
        isDraft: true,
        reviews: [
          {
            id: REVIEW_ID,
            documentType: "cv",
            status: "in_review",
            currentStep: 2,
            totalSteps: 3,
            currentStepName: "Career Service review",
            latestVersion: 2,
            approvedVersion: null,
          },
        ],
      }),
    );
    expect(html).toContain("View comments in Greenlight");
    expect(html).not.toMatch(/href=/);
    expect(html).not.toContain("greenlight.example.com");
    expect(html).not.toContain("token");
    expect(mocks.getReviewAccessLink).not.toHaveBeenCalled();
    expect(mocks.reconcileReview).not.toHaveBeenCalled();
  });
});

describe("US20-5 — Refresh status", () => {
  it("US20-5: a newer state was applied → 'Status updated' and a refresh", async () => {
    mocks.reconcileReview.mockResolvedValue({ outcome: "applied" });
    expect(await refreshReviewAction(REVIEW_ID, {})).toEqual({ status: messages.STATUS_UPDATED_MESSAGE, submitId: 1 });
    expect(mocks.reconcileReview).toHaveBeenCalledWith(STUDENT, REVIEW_ID);
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("US20-5: nothing newer (or Greenlight down, US19-7) → 'No changes', no error", async () => {
    mocks.reconcileReview.mockResolvedValue({ outcome: "unchanged" });
    expect(await refreshReviewAction(REVIEW_ID, { submitId: 2 })).toEqual({ status: messages.NO_CHANGES_MESSAGE, submitId: 3 });
  });

  it("US20-5: another student's review → Not found page", async () => {
    mocks.reconcileReview.mockRejectedValue(new NotFoundError());
    await expect(refreshReviewAction(REVIEW_ID, {})).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("US20-5: an unexpected error (e.g. the database) → a generic message", async () => {
    mocks.reconcileReview.mockRejectedValue(new Error("db down"));
    expect(await refreshReviewAction(REVIEW_ID, {})).toEqual({ error: messages.REFRESH_FAILED_MESSAGE, submitId: 1 });
  });
});

describe("US20-3/4/6 — the review list", () => {
  const base = {
    id: REVIEW_ID,
    documentType: "cv" as const,
    currentStep: null,
    totalSteps: 3,
    currentStepName: null,
    latestVersion: null,
    approvedVersion: null,
  };

  it("US20-3: in review → document, status, 'Step N of M · name' and the latest version", () => {
    const html = renderToStaticMarkup(
      createElement(ReviewList, {
        isDraft: true,
        reviews: [{ ...base, status: "in_review", currentStep: 2, currentStepName: "Career Service review", latestVersion: 2 }],
      }),
    );
    expect(html).toContain("CV · in review");
    expect(html).toContain("Step 2 of 3 · Career Service review");
    expect(html).toContain("Latest version 2");
    expect(html).toContain("Refresh status");
  });

  it("US20-3: the step bar fills 2 of 3 segments for step 2 (approved fills all 3)", () => {
    const render = (status: "in_review" | "approved") =>
      renderToStaticMarkup(
        createElement(ReviewList, { isDraft: true, reviews: [{ ...base, status, currentStep: 2, latestVersion: 2 }] }),
      );
    expect(render("in_review").match(/data-step-filled="true"/g)).toHaveLength(2);
    expect(render("approved").match(/data-step-filled="true"/g)).toHaveLength(3);
  });

  it("US20-3: approved → the approved version; no refresh (terminal)", () => {
    const html = renderToStaticMarkup(
      createElement(ReviewList, {
        isDraft: true,
        reviews: [{ ...base, status: "approved", currentStep: 3, latestVersion: 2, approvedVersion: 2 }],
      }),
    );
    expect(html).toContain("CV · approved");
    expect(html).toContain("Approved version 2");
    expect(html).not.toContain("Step 3 of 3");
    expect(html).not.toContain("Refresh status");
  });

  it("US20-4: a cancelled review has no 'View comments in Greenlight'", () => {
    const html = renderToStaticMarkup(createElement(ReviewList, { isDraft: true, reviews: [{ ...base, status: "cancelled" }] }));
    expect(html).toContain("CV · cancelled");
    expect(html).not.toContain("View comments in Greenlight");
  });

  it("US20-6: a sent application → no 'Refresh status', comments still reachable", () => {
    const html = renderToStaticMarkup(
      createElement(ReviewList, { isDraft: false, reviews: [{ ...base, status: "changes_requested", latestVersion: 1 }] }),
    );
    expect(html).toContain("CV · changes requested");
    expect(html).toContain("View comments in Greenlight");
    expect(html).not.toContain("Refresh status");
  });
});
