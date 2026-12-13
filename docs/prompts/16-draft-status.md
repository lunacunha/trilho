# Assignment 3 — Phase 2.1: "Draft" application status

Context: read `docs/integration/README.md`, `docs/integration/contract-notes.md` and decisions 049–053. Reviews from Greenlight are requested BEFORE an application is sent, but today an application is born as "Sent" with a required date sent (SPEC US02). We need a "Draft" status first. Branch: `feature/greenlight-integration`.

## Goal
A student can save an application as Draft (not sent yet), see it in the pipeline, and later mark it as sent. Drafts never count in any statistic.

## Requirements
1. Save this prompt in `docs/prompts/` with the next free number (suffix `draft-status`).
2. Update `SPEC.md`: a new user story (next free US number) for Draft, and adjust US02 so the 30-second "log a sent application" flow stays the default. Acceptance criteria:
   - The new-application form keeps "Sent" as the default; the student can choose "Not sent yet (draft)". A draft has no date sent.
   - The pipeline shows a "Draft" column before "Sent", with a count.
   - A draft card/detail has "Mark as sent": sets status Sent, date sent = today by default (editable), and records the change in the status history.
   - Drafts are excluded from: company response-time statistics, the follow-up reminder, the 60-day automatic "No response" rule, the Career Service dashboard, `npm run metrics`, and any other statistic or query that uses date sent.
   - Optional (cut if the plan gets large): a draft may have an optional job deadline (date).
3. Data: add the Draft status and make date sent nullable ONLY for drafts (database constraint: status = draft ⇔ date sent is null). Generate the migration with the project's existing Drizzle workflow. Apply it to the `dev` and `test` Neon branches only. NEVER touch `production`.
4. Tests first (red), then implementation. Cover every acceptance criterion above, including at least one test per statistic/query proving drafts are excluded. Update `docs/testing/traceability.md`.
5. Update `docs/data-model.md`, the ER diagram source if there is one, and add a decision to `docs/decisions.md` (next number) explaining why Draft exists (integration with Greenlight reviews).
6. Run the full suite. Baseline before this change: 384 tests in 36 files, all passing. All old and new tests must pass.

## Constraints
- Do not add anything about Greenlight yet (no tables, no API client, no review UI): that is the next prompts.
- Follow CLAUDE.md (fictional data only, no real-looking emails; never seed, sign up or delete accounts on dev).
- Do not commit. At the end, report: files changed, the migration name, test counts before/after, and anything you were unsure about.
