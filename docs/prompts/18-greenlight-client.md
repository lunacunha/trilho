# Assignment 3 — Phase 2.3: Greenlight API client, review service and fake Greenlight

Context: read `docs/integration/greenlight-api.yaml`, `docs/integration/contract-notes.md`, decisions 049–055, US17, US18, R13, R14 in SPEC.md, and `lib/services/reviews.ts`. Branch: `feature/greenlight-integration`. Follow `docs/ARCHITECTURE.md` layers. No UI in this prompt (next prompt).

## Part A — client and service (required)
1. Save this prompt in `docs/prompts/` with the next free number (suffix `greenlight-client`).
2. SPEC.md: a new user story (next free US) "Request a document review" with service-level acceptance criteria, and a new pure rule (next free R) for reconciliation: a GET result is applied only if its `sequence` is greater than the review's `last_sequence`; terminal reviews never change. Add a criterion for privacy: Trilho sends Greenlight only what the contract lists (no email, no student number); `externalUserId` is Trilho's internal user id; `displayName` is the student's account name. The UI must tell the student what is shared (implemented in the next prompt).
3. `lib/greenlight/client.ts` (server-only), one function per contract endpoint: create review request, get review request, create access link, cancel.
   - Base URL `GREENLIGHT_API_URL`, `Authorization: Bearer GREENLIGHT_API_KEY`.
   - `Idempotency-Key`: a new UUID per logical operation, REUSED on its retry.
   - Timeout 5 s per attempt. Exactly one retry, only on timeout, network error, 500 or 503 (honour `Retry-After` up to 2 s). Never retry 4xx.
   - Validate every response with Zod against the contract; a response that does not match is an error.
   - Typed errors: unavailable (timeout/5xx/network), conflict (409), rejected (other 4xx, with the problem `detail`), invalid response. Never log the API key.
4. Service functions in `lib/services/reviews.ts`:
   - `requestReview(user, applicationId, documentType)`: the student owns the application; the application is a Draft (decision 054); no active review for that application + document type (also enforced by the DB index). Call create; then store the review with the returned fields, including `last_sequence` = returned `sequence`.
   - `getReviewAccessLink(user, reviewId)`: owner only; not for cancelled reviews; returns `{ url, expiresAt }`.
   - `reconcileReview(reviewId)`: GET and apply with the new rule. Failure leaves the stored state unchanged (no throw to the UI).
   - Deleting an application or an account: cancel its active reviews in Greenlight first, best effort (if Greenlight is unavailable, still delete in Trilho and log the review id). Document this choice as a decision.
5. Env: add `GREENLIGHT_API_URL` and `GREENLIGHT_API_KEY` to `.env.example` (placeholders only). Do not open `.env.local` or `.env.test`; tell me what to add.

## Part B — fake Greenlight (recommended, can be cut)
6. `tests/fakes/greenlight.ts`: an in-process fake implementing the four endpoints with `node:http` on a random port (no new dependency), following the contract, with switches for: slow (beyond the timeout), 401, 500 then success, 503 with Retry-After, 409, and a malformed response. A helper sends a correctly signed webhook (R13) to Trilho's route.
7. `scripts/fake-greenlight.ts` + `npm run fake:greenlight`: runs the same fake on `localhost:4010` for manual testing, with a tiny page at the access-link URL showing the review and buttons "Upload new version", "Request changes", "Approve step", "Cancel", each sending the matching signed webhook (with increasing `sequence`) to `http://localhost:3000/api/v1/webhooks/greenlight` using `GREENLIGHT_WEBHOOK_SECRET`. Clearly labelled "FAKE GREENLIGHT — for local testing only". Never used in production.

## Tests (first, red)
Client against the fake: every typed error, timeout, retry once on 500/503 with the same Idempotency-Key, no retry on 4xx, invalid response. Service: ownership, drafts only, active-review conflict, stored fields after create, access link rules, reconcile applies only a newer sequence, delete cancels best effort (both when Greenlight is up and down). One end-to-end test: request review → fake sends signed webhooks (new_version, step_changed, approved) → Trilho state is approved with the approved version. Update `docs/testing/traceability.md`.

## Constraints
- No UI changes in this prompt. No migration unless strictly needed (tell me why).
- Tests never call a real Greenlight. Fictional data only.
- Full suite must pass (baseline 503 tests in 43 files); lint and build too.
- Do not commit. Report: files changed, tests before/after, env vars I must add, decisions added, open points.

## Answers during planning (13 Dec)
- `reconcileReview` is owner-scoped: `reconcileReview(user, reviewId)` (CLAUDE.md: every service function receives the current user).
- If storing the review fails after Greenlight created it, Trilho cancels it in Greenlight (best effort) and returns the error.
