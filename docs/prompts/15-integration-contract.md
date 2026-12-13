# Prompt 15 — Assignment 3 Phase 1: Greenlight integration contract (OpenAPI v1)

Context: read `docs/integration/README.md` and decisions 049–053 in `docs/decisions.md`. We are on branch `feature/greenlight-integration`. This phase writes the API contract between Trilho and Greenlight. Documentation only: no application code, schema, migrations or tests.

## Tasks

1. Save this prompt in `docs/prompts/` with the next free number (suffix `integration-contract`).

2. Create `docs/integration/greenlight-api.yaml`, OpenAPI 3.1, `info.version: 1.0.0`, server path prefix `/api/v1`. It describes BOTH directions:
   - `paths` = the API Greenlight exposes (Trilho is the client)
   - `webhooks` = the events Greenlight sends to Trilho's `POST /api/v1/webhooks/greenlight`

   Greenlight endpoints:
   - `POST /review-requests` — create a review request. Body: `externalApplicationId` (Trilho id, string), `documentType` (enum: cv, cover_letter, portfolio), `job` { `company`, `role`, `jobType`, `deadline` (date, optional) }, `student` { `externalUserId`, `displayName` }. No email, no file: the student uploads the first version in Greenlight's portal (PROPOSAL — mark it in the description as "to confirm with Greenlight"). Header `Idempotency-Key` required. Response 201 with a ReviewRequest.
   - `GET /review-requests/{id}` — 200 with a ReviewRequest.
   - `POST /review-requests/{id}/access-links` — 201 with `{ url, expiresAt }`; the link opens that review request in Greenlight's external portal without a login and expires after 15 minutes.
   - `POST /review-requests/{id}/cancel` — 200 with the ReviewRequest (status cancelled); 409 if it is already approved or cancelled.

   Schema ReviewRequest: `id`, `externalApplicationId`, `status` (enum: awaiting_upload, in_review, changes_requested, approved, cancelled), `currentStep` (integer, nullable), `totalSteps` (integer), `currentStepName` (string, nullable), `latestVersion` (integer, nullable), `approvedVersion` (integer, nullable), `createdAt`, `updatedAt` (date-time, UTC).

   Webhook event (one schema, `type` as discriminator): `eventId` (unique), `type` (enum: step_changed, changes_requested, new_version, approved, cancelled), `occurredAt`, `reviewRequestId`, `externalApplicationId`, `data` { `status`, `currentStep`, `totalSteps`, `version` }.
   Webhook security: headers `X-Greenlight-Timestamp` (unix seconds) and `X-Greenlight-Signature: sha256=<hex>` = HMAC-SHA256 of `<timestamp>.<raw body>` with the shared secret; Trilho rejects signatures that do not match or timestamps older than 5 minutes.
   Webhook responses from Trilho: 204 processed; 204 also for a repeated `eventId` (already processed, no change); 401 bad signature or timestamp; 404 unknown `externalApplicationId`. Greenlight retries only on timeouts and 5xx, with backoff.

   Common to all Greenlight endpoints:
   - Security scheme: `Authorization: Bearer <API key>` (one key per calling system).
   - Errors: `application/problem+json` with `type`, `title`, `status`, `detail`; reusable responses for 400, 401, 404, 409, 422, 500 and 503.
   - Same `Idempotency-Key` with a different body → 409.
   - Versioning: `/api/v1`; additive changes (new optional fields, new enum values that clients must tolerate) stay in v1; anything else goes to v2.
   - At least one example per request, response and webhook event, with fictional data only (no real-looking names or emails).

3. Create `docs/integration/contract-notes.md` (short): the status lifecycle (which events move between which statuses), the rule that a status never goes backwards from approved or cancelled, how out-of-order events are handled (compare `occurredAt`; ignore older ones), and a list "Open questions for Greenlight": first upload in the portal (proposal); how the student's portal account is created from `externalUserId`; reviewers for the demo; Greenlight's stack and hosting.

4. Validate the spec with `npx @redocly/cli@latest lint docs/integration/greenlight-api.yaml` and fix every error. Do not add dependencies to `package.json`.

5. Critical review: reread the contract as a sceptical reviewer and list, in your final report, any gap you find (missing error cases, ambiguous fields, race conditions). Fix only the clear gaps; list the rest as questions for me. Do not invent new features.

6. In `docs/integration/README.md`, replace "to be added" for the contract with a link to the file.

## Constraints
- Documentation only. The only command allowed is the lint in step 4.
- Do not change `docs/decisions.md` or `CLAUDE.md`.
- Do not commit. At the end, list the files created or changed, the lint result, and the review findings.

## Answers given during planning
1. Trilho will add a "Draft" status before "Sent" (dateSent empty); reviews attach to Draft applications. That is a SPEC change for phase 2: do NOT change SPEC.md or code now; just mention in contract-notes.md that reviews are requested on draft applications.
2. Keep job.deadline optional.
3. A new review is allowed after cancel; at most one active (non-terminal) review per externalApplicationId + documentType; creating another while one is active → 409.
4. One reviewer per step in v1. Replace the occurredAt ordering with an integer `sequence` per review request, strictly increasing; Trilho ignores events with a sequence lower than or equal to the last applied one. Keep occurredAt as information only.
5. Both Trilho (API) and a Greenlight admin can cancel; Greenlight always sends a `cancelled` event.
6. Keep approvedVersion on ReviewRequest; for `approved` events, data.version is the approved version.
7. Idempotency-Key retention: 24 hours.
