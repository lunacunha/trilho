# Integration test results — Trilho × Greenlight

_15 Dec 2026, updated 16 Dec 2026 · Assignment 3 · Basis for the testing section of the course report._

Related: [`SPEC.md`](../../SPEC.md) (US17–US20, R13–R15) · [`docs/integration/README.md`](../integration/README.md) · [`greenlight-api.yaml`](../integration/greenlight-api.yaml) (v1.0.0) · [`contract-notes.md`](../integration/contract-notes.md) · decisions 049–059 in [`docs/decisions.md`](../decisions.md).

## 1. Summary

We tested the integration at three levels. Automated tests ran against a local fake Greenlight: unit, integration and contract tests. The contract tests check the fake and Trilho's client against the pinned `greenlight-api.yaml`. A manual end-to-end run used both apps on localhost. A second manual run used both production deployments. All automated tests pass: Trilho has 645 tests in 50 files and Greenlight has 178. Both end-to-end runs passed the full review flow (request → changes requested → new version → approved → "Ready to send") and the cancel flow. One known limitation remains, and it is not caused by the integration: Greenlight's audit trail leaves the "Actor" column empty.

## 2. Test levels

| Level | Where | Greenlight used | Result |
|---|---|---|---|
| Automated: unit + integration (Vitest) | Trilho repo, Neon `test` branch | Local fake (`tests/fakes/greenlight.ts`) | 645 passing, 50 files |
| Automated: Greenlight's own suite | Greenlight repo | — | 178 passing (lint: 8 pre-existing errors, none from the integration) |
| Local end-to-end (manual) | Greenlight `localhost:3000`, Trilho `localhost:3001`, 15 Dec 2026 12:00 | Real Greenlight, local | Passed |
| Production end-to-end (manual) | `trilho-mocha.vercel.app` + `<GREENLIGHT_PROD_URL>`, 15 Dec 2026 22:27 | Real Greenlight, production | Passed |

### 2.1 Automated tests

Tests never call the real Greenlight. The **fake Greenlight** (`tests/fakes/greenlight.ts`) runs on `node:http` on a random port. It implements the four contract endpoints with Bearer auth, `Idempotency-Key` replay (same key + other body → `409`) and `application/problem+json` errors. It also follows the review lifecycle from `contract-notes.md`. It has switches that make the next requests fail: `slow` (timeout), `401`, `500`, `503` + `Retry-After`, `409` and `malformed`. As the reviewer, `emit()` changes a review and sends a webhook signed with R13. Like Greenlight, a cancel through the API is followed by a signed `cancelled` webhook. Test names start with the scenario or rule ID (e.g. `US18-4`, `R13`).

| File | Level | What it covers |
|---|---|---|
| `tests/unit/r13-webhook-signature.test.ts` | Unit (pure rule) | **Signature / HMAC (R13).** `sha256=` + lowercase hex HMAC-SHA256 of `<timestamp>.<raw body>`, checked against an independently computed HMAC. ±300 s window: 300 s valid and 301 s invalid, in both directions. Body changed by one character, another secret, a changed timestamp, missing signature or timestamp, missing `sha256=` prefix, uppercase hex, wrong length, non-digit timestamp and empty secret are all invalid. |
| `tests/unit/r14-webhook-event.test.ts` | Unit (pure rule) | **Event ordering by `sequence` (R14).** Higher sequence → applied; equal or lower → ignored; a skipped sequence (2 → 5) is still applied. **Status transitions:** terminal `approved` / `cancelled` never change; `approved` sets the approved version = `data.version`; first event on a new review; `cancelled` before any upload. Unknown type (`comment_added`) and unknown status (`on_hold`) → ignored. |
| `tests/unit/r15-review-reconcile.test.ts` | Unit (pure rule) | **Reconciliation (R15)** with the SPEC examples: newer sequence applied; equal or lower ignored; terminal reviews never change; unknown status ignored; an approved version is kept only for an approved result; sequence 0 never overwrites a fresh review. |
| `tests/unit/greenlight-client.test.ts` | Unit, against the fake | **API client (decision 058).** The four endpoints, with Bearer auth and an `Idempotency-Key` on POST (none on GET), and a new key for each operation. **Retries:** exactly one retry on timeout, network error, `500` or `503`, always with the same key. `Retry-After` is honoured up to 2 s. Unavailable after two failures; missing configuration sends no request. **Errors never retried:** `401`, `404`, `422`, `409` (conflict) and malformed responses (Zod contract validation). Unknown fields and enum values are tolerated. The API key and the idempotency keys never appear in errors or logs. |
| `tests/unit/greenlight-webhook-errors.test.ts` | Unit (route, service mocked) | **Errors (US18-7).** An unexpected failure gives `500` problem+json, so Greenlight retries. The log has the `eventId` but no secret, signature or body. A missing `GREENLIGHT_WEBHOOK_SECRET` → `500`. |
| `tests/unit/validation.test.ts` (US18 block) | Unit (contract shape) | **Contract shape.** The contract's `newVersion` example is accepted by `greenlightWebhookEventSchema`. Nullable step, step name and version are accepted, and extra members are ignored. An unknown type or status passes the schema (R14 ignores it). Missing required fields, `sequence` < 1 or fractional, step / total steps / version 0, and a bad `occurredAt` are rejected. |
| `tests/integration/greenlight-webhook-route.test.ts` | Integration (route → service → test DB) | **Webhook endpoint end to end.** `204` applied. `401` for a missing signature, a missing timestamp, a tampered body, another secret, or a timestamp ±6 min; ±4 min is accepted. The signature is checked before the body, so unsigned invalid JSON → `401`, not `400`. `400` for non-JSON or a body that breaks the contract. `404` for an unknown review or a mismatched `externalApplicationId`. `204` with no change for a duplicate `eventId`, an out-of-order sequence, a terminal review, an unknown type or an unknown status. |
| `tests/integration/reviews.test.ts` | Integration (service → test DB) | **Idempotency and ordering in the database (US18, decision 055).** The same `eventId` twice is a duplicate, applied once, even when the retry has a newer sequence. Concurrent deliveries of one event are applied once (row lock). A late sequence is ignored and recorded as not applied. A full `changes_requested` → `new_version` → `approved` sequence ends approved with version 2. At most one active review per application + document type. Deleting an application deletes its reviews and their webhook events. |
| `tests/integration/review-requests.test.ts` | Integration, against the fake | **Requesting and managing reviews (US19, US20-3).** Own drafts only (other student / sent / Career Service / unknown type rejected, nothing sent). One active review per document (also on Greenlight `409`). What is stored, and cancel-on-store-failure (decision 057). Privacy: the exact request body, no email, no `@`, display name cut to 200 characters. Access links: new each time, owner only, none for a cancelled review. Greenlight unavailable: user message, nothing stored, retry creates the review once. Reconciliation (R15) is owner-scoped and never throws. Deleting an application or account cancels active reviews first, and still deletes when Greenlight is down, logging the Greenlight id (decision 056). |
| `tests/integration/greenlight-e2e.test.ts` | Integration, fake + real route handler | **Automated end to end.** `requestReview` → the fake emits `new_version`, `step_changed`, `changes_requested`, `new_version`, `step_changed`, `approved`. Every webhook → `204`; the review ends `approved`, approved version 2, last sequence 6, all six events applied. A webhook signed with another secret → `401`, no change. Cancel through the API → signed `cancelled` webhook → review cancelled; repeating the cancel with the same key sends no second webhook. Deleting a draft cancels its review, and nothing is left or recreated whenever the `cancelled` webhook lands. |
| `tests/unit/review-actions.test.ts` | Unit (Server Actions + rendered list) | **Screens (US20-1 to US20-6).** Each service result maps to the student's message. "View comments in Greenlight" redirects to a link made at click time; the URL is never returned, rendered (`href`) or logged. "Refresh status" shows "Status updated" or "No changes". Review list texts ("CV · approved", "Approved version 2", "Step 2 of 3 · …"). Sent applications are read-only. |
| `tests/unit/review-summary.test.ts` | Unit (pure rule) | **Pipeline card (US20-7, US20-8).** One line per document type, the most recent non-cancelled review, in a fixed order. "Ready to send" only when a review is approved and none is active. |
| `tests/unit/contract-greenlight-yaml.test.ts` | Contract (fake + client against the YAML) | **Contract test, 17 `CONTRACT` tests.** Every schema is read from `greenlight-api.yaml` (`$ref` resolved inside the file) and checked with JSON Schema validation; nothing is copied by hand. **Responses:** every status declared for each of the four operations is produced by the fake and checked for status, media type (`application/json` or `application/problem+json`), body schema, `problem.status` = HTTP status and declared headers (`Retry-After` an integer); `GET` is checked in all five review statuses; an `Idempotency-Key` repeat returns the original status and body. **Request schema:** bodies at the maximum lengths (counted in code points) are accepted; every body the YAML rejects (too long, bad or impossible `deadline`, unknown `documentType`, missing fields) gets `422`. **Webhooks:** every event type is a valid `WebhookEvent`, sent to the stated path, with a timestamp within 300 s and a signature recomputed independently; sequences increase; a cancel through the API is followed by a signed `cancelled` event. **Client:** the create bodies, `Idempotency-Key`, Bearer auth and paths sent by `lib/greenlight/client.ts` match the contract. A last test fails if any declared status or event type was not checked. The fake's off-contract switches (`malformed`, `slow`) and the portal pages are left out on purpose. |
| `tests/integration/draft.test.ts`, `tests/unit/validation.test.ts` (draft blocks) | Integration + unit | **Drafts (US17)**, the precondition for a review: create, Draft column, Mark as sent, deadline, and drafts excluded from every statistic. |

**Contract level.** The pinned copy of `greenlight-api.yaml` (v1.0.0) is the shared contract. Greenlight's repo holds the official version. Trilho checks the contract in four ways: Zod validation of every Greenlight response in the client; the webhook schema tests built from the contract's example; a fake that implements the contract's endpoints and lifecycle; and the contract test (`tests/unit/contract-greenlight-yaml.test.ts`), which checks the fake and the client's requests against the YAML itself.

Writing the contract test found one gap in the fake: it accepted create bodies the YAML rejects. It did not enforce the `maxLength` limits or `format: date` on `job.deadline` (e.g. `2027-02-30`). The fake now answers `422` for these, counting length in code points as JSON Schema does.

**Mutation check.** To confirm that the contract test catches drift, the fake was changed by hand twice and the suite run each time; both changes were then undone. Sending `occurredAt: "yesterday"` in webhooks failed 3 tests. Sending errors as `application/json` instead of `application/problem+json` failed 8 tests.

The contract test checks the fake and the client, not the real Greenlight. The two manual end-to-end runs in §3 and §4 are the check against the real implementation.

### 2.2 Manual end-to-end tests

Both runs used the same steps, the fictional student account `demo@up.pt` and three fictional reviewer accounts (`example.com`): `peer.reviewer` (step 1), `career.service` (step 2) and `mentor.reviewer` (step 3). **Local:** Greenlight on `localhost:3000` and Trilho on `localhost:3001`, 15 Dec 2026 12:00. **Production:** `trilho-mocha.vercel.app` with Greenlight at `<GREENLIGHT_PROD_URL>`, 15 Dec 2026 22:27.

## 3. End-to-end scenario — review with changes requested, then approved

| # | Step | System | Expected result | Result (local) | Result (production) | Screenshot |
|---|---|---|---|---|---|---|
| 1 | Student opens a draft application and presses **Request review** (CV) | Trilho | "Review requested."; review listed as "CV · awaiting upload" | Passed | Passed | screenshot: ___ |
| 2 | Student presses **View comments in Greenlight** | Trilho → Greenlight | Browser goes to Greenlight's portal via the temporary access link, without a new login | Passed | Passed | screenshot: ___ |
| 3 | Student uploads `CV_Alex_Martins_v1.pdf` (version 1) | Greenlight | Version 1 stored; review in review at step 1 | Passed | Passed | screenshot: ___ |
| 4 | `peer.reviewer` approves step 1 | Greenlight | Review moves to step 2 | Passed | Passed | screenshot: ___ |
| 5 | `career.service` requests changes, with a comment | Greenlight | Review status: changes requested | Passed | Passed | screenshot: ___ |
| 6 | Trilho receives the webhook | Greenlight → Trilho | Trilho shows "changes requested" for the CV | Passed | Passed | screenshot: ___ |
| 7 | Student opens Greenlight again and reads the comment | Greenlight | Comment shown under "Feedback from reviewers" | Passed | Passed | screenshot: ___ |
| 8 | Student uploads `CV_Alex_Martins_v2.pdf` (version 2) | Greenlight | Review resumes at step 2 (the step that requested changes) | Passed | Passed | screenshot: ___ |
| 9 | `career.service` approves step 2 (version 2) | Greenlight | Review moves to step 3 | Passed | Passed | screenshot: ___ |
| 10 | `mentor.reviewer` approves step 3 (final approval) | Greenlight | Review status: approved, approved version 2 | Passed | Passed | screenshot: ___ |
| 11 | Trilho receives the `approved` webhook | Greenlight → Trilho | Detail page: "CV · approved", "Approved version 2"; pipeline card: "Ready to send" | Passed | Passed | screenshot: ___ |

Step 8 confirms the behaviour that `contract-notes.md` open question 3 proposed: a new version continues at the step that requested changes.

## 4. Cancel scenario — deleting the application cancels the review

| # | Step | System | Expected result | Result (local) | Result (production) | Screenshot |
|---|---|---|---|---|---|---|
| 1 | Student has a draft with an active review (requested from Trilho) | Trilho + Greenlight | Review active in both systems | Passed | Passed | screenshot: ___ |
| 2 | Student deletes the application in Trilho and confirms | Trilho → Greenlight | Trilho calls `cancel` for the active review first, then deletes the application (US19-8, decision 056) | Passed | Passed | screenshot: ___ |
| 3 | Greenlight shows the review | Greenlight | Review cancelled | Passed | Passed | screenshot: ___ |
| 4 | Greenlight audit trail | Greenlight | Entries "Review requested (Trilho)" and "Cancelled by Trilho" | Passed | Passed | screenshot: ___ |

## 5. Mapping of tests to requirements

| Requirement | Automated tests | Manual E2E |
|---|---|---|
| **US17** Draft application | `tests/integration/draft.test.ts` (US17-1 to US17-5); `tests/unit/validation.test.ts` (draft and Mark-as-sent input) | Precondition of §3 and §4 (review requested on a draft) |
| **US18** Review status in sync by webhook | `tests/integration/greenlight-webhook-route.test.ts` (US18-1 to US18-7, HTTP level); `tests/integration/reviews.test.ts` (US18-2 to US18-7, service + DB); `tests/unit/greenlight-webhook-errors.test.ts` (US18-7, `500`); `tests/unit/validation.test.ts` (webhook body); `tests/integration/greenlight-e2e.test.ts` | §3 steps 6 and 11; §4 step 3 |
| **US19** Request a document review | `tests/integration/review-requests.test.ts` (US19-1 to US19-8); `tests/unit/greenlight-client.test.ts` (US19-2, US19-3, US19-5 to US19-8, decision 058); `tests/integration/greenlight-e2e.test.ts` (US19-3, US19-8) | §3 steps 1–2; §4 step 2 |
| **US20** See and act on reviews | `tests/unit/review-actions.test.ts` (US20-1 to US20-6); `tests/unit/review-summary.test.ts` (US20-7, US20-8); `tests/integration/review-requests.test.ts` (US20-3, US20-6) | §3 steps 1, 2, 6, 11 |
| **R13** Webhook signature | `tests/unit/r13-webhook-signature.test.ts`; `tests/integration/greenlight-webhook-route.test.ts` (US18-1); `tests/integration/greenlight-e2e.test.ts` (wrong secret → `401`) | Every webhook in §3 and §4 accepted with the real shared secret |
| **R14** Webhook event application | `tests/unit/r14-webhook-event.test.ts`; `tests/integration/reviews.test.ts`; `tests/integration/greenlight-webhook-route.test.ts` (US18-3 to US18-6) | §3: six state changes applied in order |
| **R15** Reconciliation | `tests/unit/r15-review-reconcile.test.ts`; `tests/integration/review-requests.test.ts` (US19-7); `tests/unit/review-actions.test.ts` (US20-5) | Checked by hand in production, 15 Dec 2026: "Refresh status" showed "No changes" (webhooks had already kept Trilho in sync) |
| **Contract** `greenlight-api.yaml` | `tests/unit/contract-greenlight-yaml.test.ts` (fake and client against the YAML) | §3 and §4 against the real Greenlight |

## 6. Known limitations

- **Greenlight audit trail: "Actor" column empty.** This was already the case before the integration and is not caused by it. The entries themselves ("Review requested (Trilho)", "Cancelled by Trilho") are correct.
- **Greenlight lint:** 8 errors that existed before the integration. None were introduced by it.
- **Webhook before the review is stored** (`contract-notes.md` open question 7): Trilho answers `404` and Greenlight does not retry `4xx`. Trilho reduces the risk by cancelling a review it could not store (decision 057).
- **Delete while Greenlight is down:** Trilho still deletes and only logs the Greenlight id of each review it could not cancel (decision 056). Such reviews must be cancelled by hand.
- **Contract mismatches found by the contract test**, to settle with Greenlight:
  - **Repeated access-link request.** The YAML says a repeat with the same `Idempotency-Key` returns the original body. `contract-notes.md` (Greenlight D14) says it returns a new token with the original `expiresAt`. The fake follows the YAML.
  - **Access-link URL.** The fake returns `/portal/r/{id}?token=…`; the real Greenlight returns `/trilho/open?token=…`. The YAML only requires a URI, so both are valid.
  - **Whitespace-only text.** The fake answers `422` for a field that is only whitespace, but the YAML's `minLength: 1` accepts it.
- **Screenshots** for §3 and §4 are still to be added.

## 7. Test data (fictional only)

| Data | Used in |
|---|---|
| Student account `demo@up.pt` (seeded demo account) | Local and production E2E |
| Reviewer accounts `peer.reviewer`, `career.service` and `mentor.reviewer` (`example.com` addresses) | Local and production E2E (Greenlight) |
| `CV_Alex_Martins_v1.pdf`, `CV_Alex_Martins_v2.pdf` (fictional CV) | Uploads in §3 |
| Fictional companies and names in the automated tests (e.g. "Fictional Lumen Energy", "Student A (fictional)", `trilho.example.com`) | Automated tests |
| Test-only keys and secrets (e.g. `test-only-webhook-secret-not-real`) | Automated tests; the real keys live only in environment variables |
