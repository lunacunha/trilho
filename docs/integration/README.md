# Greenlight integration

Trilho and Greenlight are two separate products that talk through REST APIs (Assignment 3, see decisions 049–053).

## What it is

Before sending an application, a student asks Trilho for a review of their CV or cover letter. Greenlight runs the review (e.g. peer → Career Service → mentor) and tells Trilho the result.

## Flow

1. The student clicks **Request review** on an application in Trilho.
2. Trilho calls the Greenlight API to create a review request.
3. Reviewers comment and approve or request changes in Greenlight.
4. If changes are requested, the Trilho card shows **View comments in Greenlight**. It opens the document in Greenlight's external portal through a temporary signed link (no new login).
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
- **Not yet:** the API client (create, get, access links, cancel), the local fake Greenlight for tests, and the UI.

## Planning doc

Private, shared between Luna and Eduardo: https://claude.ai/artifact/WmaHA1uHcj8L1VWjxBx7TM
