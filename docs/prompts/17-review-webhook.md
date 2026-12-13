# Assignment 3 — Phase 2.2: review-request tables and Greenlight webhook

Context: read `docs/integration/greenlight-api.yaml` (the `webhooks` section and the ReviewRequest schema), `docs/integration/contract-notes.md`, decisions 049–054 and US17 in SPEC.md. Branch: `feature/greenlight-integration`. Follow the layers in `docs/ARCHITECTURE.md`: pure rules in `lib/rules/`, logic in `lib/services/`, thin route handler.

## Goal
Trilho stores the state of each Greenlight review and keeps it in sync through the webhook `POST /api/v1/webhooks/greenlight`, exactly as the contract says. No API client and no UI yet (next prompts).

## Requirements
1. Save this prompt in `docs/prompts/` with the next free number (suffix `review-webhook`).
2. SPEC.md: add a user story (next free US number) "Review status stays in sync with Greenlight" with acceptance criteria, and new pure rules (next free R numbers) with examples:
   - Signature check: valid only if `X-Greenlight-Signature` = `sha256=` + HMAC-SHA256 of `<timestamp>.<raw body>` with the shared secret (constant-time comparison) AND the timestamp is within ±5 minutes of now.
   - Event application: an event is applied only if its `sequence` is greater than the review's last applied sequence; a review in `approved` or `cancelled` never changes; unknown event types change nothing.
3. Data (Drizzle, next migration):
   - `review_request`: id, `application_id` (FK, cascade on delete, so account and application deletion also remove reviews), `greenlight_id` (unique), `document_type` (cv, cover_letter, portfolio), `status` (awaiting_upload, in_review, changes_requested, approved, cancelled), `current_step`, `total_steps`, `current_step_name`, `latest_version`, `approved_version`, `last_sequence` (not null, default 0), `created_at`, `updated_at`. At most one active review (status not approved/cancelled) per application + document type (partial unique index).
   - `webhook_event`: `event_id` (primary key, for duplicates), `review_request_id`, `type`, `sequence`, `received_at`, `applied` (boolean).
   - Apply the migration to `dev` and `test` only. NEVER `production`.
4. Service `lib/services/reviews.ts`: `applyWebhookEvent(event)` in one transaction: record the `eventId` (a repeated eventId → "duplicate", no change); find the review by `reviewRequestId`; unknown review → "not found"; apply the rules; update the review fields from `data`.
5. Route handler `app/api/v1/webhooks/greenlight/route.ts`: read the RAW body (before parsing), verify the signature with `GREENLIGHT_WEBHOOK_SECRET`, validate the body with Zod against the contract, call the service. Responses exactly as the contract: 204 (applied, duplicate, old sequence, unknown type), 400 (invalid JSON/body), 401 (bad signature or timestamp), 404 (unknown review/application), 500 (unexpected; Greenlight retries). Errors as `application/problem+json`.
6. Make sure `proxy.ts` (auth) lets this route through without a session: the signature is its authentication. Nothing else under `/api` may become public.
7. Env: add `GREENLIGHT_WEBHOOK_SECRET` to `.env.example` with a placeholder. Do not open or edit `.env.local` or `.env.test`: tell me which variables I must add there. Tests set their own fictional secret.
8. Tests first (red), then implementation: unit tests for both rules (examples from SPEC), integration tests for the service, and route tests covering every response code, a tampered body, an old timestamp, a future timestamp, a duplicate eventId, an out-of-order sequence, a terminal status, and an unknown event type. Update `docs/testing/traceability.md`.
9. Docs: `docs/data-model.md` (tables, ER diagram), a decision in `docs/decisions.md` (next number) for the table design and the "sequence + eventId" approach, and `docs/integration/README.md` if anything changed.
10. Full suite must pass (baseline: 426 tests in 37 files). Run lint and build.

## Constraints
- No Greenlight API client, no fake Greenlight, no UI: next prompts.
- Never log the secret or the signature.
- Follow CLAUDE.md (fictional data only; never seed or create accounts on dev).
- Do not commit. Report: files changed, migration name, tests before/after, the env variables I must set, and open points (e.g. a webhook that arrives before Trilho has stored the review).
