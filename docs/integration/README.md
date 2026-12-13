# Greenlight integration

Trilho and Greenlight are two separate products that talk through REST APIs (Assignment 3, see decisions 049–053).

## What it is

Before sending an application, a student asks Trilho for a review of their CV or cover letter. Greenlight runs the review (e.g. peer → Career Service → mentor) and tells Trilho the result.

## Flow

1. The student clicks **Request review** on an application in Trilho.
2. Trilho calls the Greenlight API to create a review request.
3. Reviewers comment and approve or request changes in Greenlight.
4. If changes are requested, the student presses **View comments in Greenlight** on the application page. It opens the document in Greenlight's external portal through a temporary signed link (no new login).
5. The student uploads a new version there.
6. On approval, Greenlight sends a webhook and the Trilho card shows **Ready to send**.

## Draft API

The contract is [`greenlight-api.yaml`](greenlight-api.yaml) (OpenAPI 3.1, v1.0.0); lifecycle, ordering and open questions are in [`contract-notes.md`](contract-notes.md).

**Greenlight** (called by Trilho):
- `POST /api/v1/review-requests`: create a review request
- `GET /api/v1/review-requests/{id}`: read its current state
- `POST /api/v1/review-requests/{id}/access-links`: create a temporary signed link to the portal
- `POST /api/v1/review-requests/{id}/cancel`: cancel the review

**Trilho** (called by Greenlight):
- `POST /api/v1/webhooks/greenlight`: events `step_changed`, `changes_requested`, `new_version`, `approved`, `cancelled`

**Common:** Bearer API key · HMAC signature on webhooks · errors as `application/problem+json` · `Idempotency-Key` header on POST · `eventId` to ignore duplicate webhooks · `/v1` in the path.

## Trilho side (built so far)

- **Webhook** `POST /api/v1/webhooks/greenlight` (`app/api/v1/webhooks/greenlight/route.ts`): no session (`/api` is outside the auth proxy); authenticated by the HMAC signature (R13) with `GREENLIGHT_WEBHOOK_SECRET`. Applies events with R14 through `lib/services/reviews.ts`. US18 in `SPEC.md`, decision 055.
- **Tables** `review_request` (current state of each review, `last_sequence`) and `webhook_event` (every received `eventId`, applied or not): see `docs/data-model.md`.
- **API client** `lib/greenlight/client.ts` (server only): one function per endpoint; `GREENLIGHT_API_URL` (origin) + `/api/v1`, `Bearer GREENLIGHT_API_KEY`; 5 s timeout, one retry on timeout / network error / 500 / 503 with the same `Idempotency-Key` (`Retry-After` up to 2 s), never on 4xx; responses validated with Zod; typed errors in `lib/greenlight/errors.ts`. Decision 058.
- **Service** `lib/services/reviews.ts` (US19): `requestReview` (own drafts only, one active review per document, privacy US19-4), `getReviewAccessLink` (never stored or logged), `reconcileReview` (GET + R15, owner-scoped, never throws on Greenlight failures). Deleting an application or an account cancels its active reviews first, best effort (decision 056); a review Trilho cannot store is cancelled (decision 057).
- **Fake Greenlight** `tests/fakes/greenlight.ts`: the four endpoints on `node:http`, with switches (slow, 401, 500, 503 + `Retry-After`, 409, malformed) and signed webhooks. Like Greenlight, a cancel through the API is followed by a signed `cancelled` webhook (`settled()` waits for it in tests). Tests start it on a random port and deliver webhooks straight to the route handler. `npm run fake:greenlight` runs it on `localhost:4010` for manual testing: each access link opens a page labelled "FAKE GREENLIGHT — for local testing only" with buttons that send signed webhooks to `http://localhost:3000/api/v1/webhooks/greenlight`. Needs `GREENLIGHT_API_KEY` and `GREENLIGHT_WEBHOOK_SECRET` in `.env.local`, and `GREENLIGHT_API_URL=http://localhost:4010`.
- **UI** (US20, decision 059):
  - Application detail page (`app/applications/[id]/`): a "Document review" section. A draft has the document choice, the privacy notice and **Request review**. Each review shows its status, step and versions, **View comments in Greenlight** (a Server Action creates the access link at click time and redirects; the link is never in the page) and, on drafts, **Refresh status** (R15, only when pressed). A sent application shows its reviews read-only.
  - Pipeline: draft cards show one line per document (e.g. "CV · in review (2/3)") and **Ready to send** when a review is approved and none is active (`lib/rules/review-summary.ts`).

## Manual flow (local, fake Greenlight)

Never against production, and never with real names or emails other than your own account.

1. In `.env.local`: `GREENLIGHT_API_URL=http://localhost:4010`, and any test-only `GREENLIGHT_API_KEY` and `GREENLIGHT_WEBHOOK_SECRET` (the fake and Trilho read the same values).
2. Terminal 1: `npm run fake:greenlight`. Terminal 2: `npm run dev`.
3. Log in with your own student account and create an application with **Not sent yet (draft)**.
4. On its page, under **Document review**: read the notice, choose **CV**, press **Request review** → "CV · awaiting upload".
5. Press **View comments in Greenlight** → the "FAKE GREENLIGHT" portal page opens.
6. In the portal, press in order: **Upload new version**, **Request changes**, **Upload new version**, **Approve step** three times. Each message should say "Trilho answered 204".
7. Go back to Trilho and reload the page → "CV · approved", approved version 2. The pipeline card shows "CV · approved" and **Ready to send**.
8. **Refresh status** (active reviews on drafts only): with webhooks working it shows "No changes", because the webhook already updated Trilho. To see "Status updated", restart the fake with webhooks pointed nowhere (`TRILHO_WEBHOOK_URL=http://localhost:9/x npm run fake:greenlight`), request a cover-letter review, press **Upload new version** in its portal ("Delivery to Trilho failed"), then **Refresh status** in Trilho → "Status updated", "in review".
9. Stop the fake and press **Request review** → "The review service is unavailable. Try again in a few minutes."; the application is unchanged.
10. **Mark as sent** → the reviews stay, read-only (no request, no refresh).

## Planning doc

Private, shared between Luna and Eduardo: https://claude.ai/artifact/WmaHA1uHcj8L1VWjxBx7TM
