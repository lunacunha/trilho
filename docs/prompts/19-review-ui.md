# Assignment 3 — Phase 2.4: review UI (the combined flow visible to the student)

Context: read US17, US18, US19, R15 in SPEC.md, decisions 054–058, `lib/services/reviews.ts`, `tests/fakes/greenlight.ts` and `scripts/fake-greenlight.ts`. Branch: `feature/greenlight-integration`. Follow `docs/ARCHITECTURE.md` (UI → thin Server Actions → services) and the existing visual style and accessibility rules.

## Goal
A student can, from a Draft application, request a review of a document, see its status in the detail page and on the pipeline card, open Greenlight to read comments and upload versions, refresh the status, and see "Ready to send" once approved.

## Requirements
1. Save this prompt in `docs/prompts/` with the next free number (suffix `review-ui`).
2. SPEC.md: a new user story (next free US) "See and act on document reviews" with acceptance criteria for everything below.
3. Detail page of a Draft: a "Document review" section.
   - A document-type choice (CV, cover letter, portfolio) and a "Request review" button.
   - Before the button, a short notice of what is shared with Greenlight: company, role, job type, deadline and the account name; no email, no student number (US19-4).
   - Error messages: conflict → "A review of this document is already active."; unavailable → "The review service is unavailable. Try again later." The application is never affected.
   - For each review: document type, status label, "step N of M · <step name>" when in review, latest version, approved version when approved.
   - "View comments in Greenlight": a Server Action calls `getReviewAccessLink` at click time and redirects to the URL. The URL is never rendered into the page HTML, stored or logged. Not shown for cancelled reviews.
   - "Refresh status": calls `reconcileReview` for that review (manual only; never on page load) and shows "Status updated" or "No changes".
   - Sent (non-draft) applications show their reviews read-only (no request, no refresh needed).
4. Pipeline card (drafts): a short review line, e.g. "CV · in review (2/3)", "CV · changes requested", "CV · approved". A draft with at least one approved review and no active review shows "Ready to send". Extend the pipeline service with a small review summary per card (no N+1 queries).
5. Fixes from the last prompt:
   - The fake Greenlight sends a signed `cancelled` webhook when Trilho cancels through the API (the contract says Greenlight always sends it).
   - `displayName` is truncated to 200 characters before it is sent (contract limit).
6. Accessibility: keyboard only, visible focus, labels, status messages announced (`role="status"`/`aria-live`), works at 375 px; keep the WCAG AA palette and the contrast test passing.
7. Tests: Server Actions map each service error to the right message; the pipeline service returns the review summary and "Ready to send" correctly (including: active review present → not ready; only cancelled reviews → not ready); the access-link action never returns the URL in the rendered output; the two fixes in step 5. Update `docs/testing/traceability.md`.
8. Docs: `docs/integration/README.md` (how to run the manual flow), and a decision in `docs/decisions.md` (next number) for "manual refresh, not on page load" and "access link generated at click time".
9. Full suite must pass (baseline 575 tests in 47 files); lint and build too.

## Manual check (for me, at the end)
Write in the report the exact steps: `npm run fake:greenlight` + `npm run dev` → create a draft → request a CV review → "View comments in Greenlight" opens the fake portal → press "Upload new version", "Request changes", "Upload new version", "Approve step" ×3 → refresh the Trilho page → card shows "Ready to send" → "Mark as sent".

## Constraints
- No migration (tell me if one seems needed, and why, before doing it).
- No real Greenlight calls in tests. Fictional data only. Never seed or create accounts on dev.
- Do not commit. Report: files changed, tests before/after, decisions added, manual steps, open points.

## Decisions taken when planning (product owner, 13 Dec)
- The UI keeps the error wording already in SPEC US19-2/US19-6 and the service ("…already in progress.", "…Try again in a few minutes."), not the wording above.
- The pipeline card shows one line per document type: its most recent review that is not cancelled.
