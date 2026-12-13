# Prompt 14 — Assignment 3 setup: Greenlight integration docs

Context: Assignment 3 integrates Trilho with Greenlight (Eduardo Cunha's product, an approval hub for marketing assets). We chose INTEGRATION (two separate products, REST APIs), not a merger. This prompt is documentation only: do not write application code, migrations or tests. We are on branch `feature/greenlight-integration`.

## Tasks

1. Save this prompt in `docs/prompts/`, using the next free number and the existing naming pattern (suffix `integration-setup`).

2. Create `docs/integration/README.md` (short, max ~40 lines):
   - What the integration is: before sending an application, a student asks Trilho for a review of their CV or cover letter; Greenlight runs the review (e.g. peer → Career Service → mentor) and tells Trilho the result.
   - Flow: student clicks "Request review" in Trilho → Trilho calls the Greenlight API → reviewers comment and approve or request changes in Greenlight → if changes are requested, the Trilho card shows "View comments in Greenlight", which opens the document in Greenlight's external portal via a temporary signed link → the student uploads a new version there → on approval Greenlight sends a webhook and the card shows "Ready to send".
   - Draft API (contract to be finalised in `docs/integration/greenlight-api.yaml`):
     - Greenlight: `POST /api/v1/review-requests`, `GET /api/v1/review-requests/{id}`, `POST /api/v1/review-requests/{id}/access-links`, `POST /api/v1/review-requests/{id}/cancel`
     - Trilho: `POST /api/v1/webhooks/greenlight` (events: step_changed, changes_requested, new_version, approved, cancelled)
     - Common: Bearer API key, HMAC signature on webhooks, errors as application/problem+json, Idempotency-Key on POST, eventId to ignore duplicate webhooks, /v1 in the path.
   - Planning doc (private, shared between Luna and Eduardo): https://claude.ai/artifact/WmaHA1uHcj8L1VWjxBx7TM

3. Append to `docs/decisions.md`, numbered after the last existing decision, in the same format as the existing ones, dated 2026-12-13:
   - Integration, not merger: different domains; less risk before the 18 Dec presentation; gives the test cases the assignment asks for.
   - Core idea: Greenlight reviews students' application documents (CV, cover letter) before they are sent.
   - Option B: students read comments and upload new versions in Greenlight's external portal, not inside Trilho. Reasons: each product does what it does best; the hand-off between products makes the integration visible in the demo; smaller API, more time for testing. Rejected: option A (comments and uploads inside Trilho via the API).
   - Temporary signed link: Trilho opens the right document in Greenlight without a new login.
   - Two repositories, no new combined repo: keeps commit history (evidence of LLM practice and individual contribution) and the existing deployments; cross-collaborator access instead. Rejected: zip copies; monorepo via git subtree.

4. Add a section "Greenlight integration" to `CLAUDE.md`:
   - One-paragraph context and a pointer to `docs/integration/README.md`.
   - The contract lives in `docs/integration/greenlight-api.yaml`; Greenlight's repo holds the official version, Trilho keeps a pinned copy. Never change the contract without updating both.
   - Rules: API keys and webhook secrets only in environment variables (`GREENLIGHT_API_URL`, `GREENLIGHT_API_KEY`, `GREENLIGHT_WEBHOOK_SECRET`), never in code, tests or commits; tests never call the real Greenlight, they use a local fake; never use real-looking names or emails in tests, seeds or demo data; the existing suite (384 tests, 36 files as of 2026-12-13) must keep passing.

## Constraints
- Documentation only. Do not touch application code, the schema or tests. Do not run commands.
- Keep the existing style and language (English) of each file.
- Do not commit. At the end, list the files you created or changed.
