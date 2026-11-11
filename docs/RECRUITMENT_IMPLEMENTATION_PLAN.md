# Saved User-module signatures follow-up

Reuse `user_signatures` for all required manual seven-stage signing. Validate the real actor's registered PNG/JPEG, snapshot its owner/source date with the image, show it in the popup/history and render both formats in completion PDFs. Block missing-image manual signatures; preserve truthful automatic approvals and immutable historical records. Invalidate recruitment profile readiness when User Management saves/removes an image. Add synthetic User-module API provisioning, missing/replaced/removed/proxy-signature checks and browser image/PDF verification; no database migration is needed.

# User-module C-Level appointment follow-up

Expose approved HRMS editors from the existing User module in the RRF approver selector. Use the existing per-RRF `approverId` as the explicit appointment; remove the requirement to pre-grant a broad C-Level workflow role for ordinary appointments. Extend record/register/company visibility only to RRFs naming that user, preserving all stage gates, real-user audit attribution, sensitive-document permissions and protected self-approval. Do not change global roles or seed new assignments. Reuse existing schema, so no migration is necessary.

Files changed: recruitment workflow route/access helper, popup selector/help, synthetic QA/browser harness and documentation. Added `scripts/rrf-user-approver-qa.mjs` for no-prior-role approval, scope/KPI isolation and invalid-account cases. The browser seven-stage journey now selects an approver from User Management with no prior recruitment responsibility and uses that account for both approval checkpoints.

# Administrator delegation follow-up

Added a recruitment-only Super Admin Edit Mode for both existing administrator roles. The top-bar button sits immediately beside Refresh, with a second control in the RRF popup. Delegation is validated per request without replacing the authenticated user; business scope/stage checks use the represented person while signatures and audit records preserve the actual administrator and mandatory reason. Existing JSON snapshots hold the added immutable attribution, so no database migration, reset, seed or role reassignment is required.

Changed: `routes/rrfWorkflow.ts`, `lib/recruitmentAccess.ts`, frontend layout/recruitment API/dialog and documentation. Added: backend `recruitmentDelegation.ts`, frontend `recruitment-admin-mode.ts` / `recruitment-admin-mode-button.tsx`, synthetic API and Chromium delegation checks. Tests use the same disposable synthetic database. Historical eleven-stage functionality remains under normal permissions.

# RRF-centred recruitment revision — 4 November 2026

The latest user instruction supersedes the primary eleven-stage UI with **seven stages inside Recruitment Requests**. Historical eleven-stage applications and bookmarks remain intact. There is one Site Allowance field.

1. Add `hrmsRrfWorkflow.ts` and `20261104_rrf_seven_stage_workflow.sql`: RRF process, per-candidate progress, versioned recommendations, signatures, FTE/ICS checklist definitions, immutable events/reports and in-app notifications. Existing applications default to process version 1; new RRF workflow applications explicitly use version 2.
2. Add `routes/rrfWorkflow.ts` to the authenticated Express router. Scope requester/C-Level/HR responsibilities through existing user assignments. Keep all transitions explicit, transactional and attributable to the signed-in user.
3. Embed `RrfWorkflowDialog` in the existing RRF register. Use seven navigation steps on the left; retain historical editing/imports. Add checklist management and scoped responsibility configuration without changing global roles.
4. Verify all seven stages, revision/signature loops, KIV/reactivation, second interview, multi-hire capacity, employee/history idempotency, company isolation, sensitive documents and view-only enforcement on a self-created synthetic database.
5. Run typecheck/build, existing regression suites and Chromium journeys for both process versions. Apply the reviewed additive migration only to the verified workspace development target after private backup and unchanged-record verification. Production remains a separate release operation.

RRF status remains separate from candidate progress. New RRFs complete when finalised hires fill their headcount; historical RRF completion semantics and stored values are preserved. Remaining vacancies are reported separately from total requested heads.

## Development installation of the revision

On 4 November at approximately 06:12 UTC, the guarded installer applied the seven-stage migration to the verified helium workspace development database, distinct from live. It saved a private backup and verified original columns/records in all 56 existing tables unchanged. Eight new tables are installed. Role assignment and real checklist configuration remain administrator/HR tasks. The API and web development servers were verified reachable after refreshing the API process. Production remains untouched.

## Previous implementation history

# Recruitment implementation plan

## Verified baseline (4 November 2026)
The requested source paths exist in the current tree. Existing architecture is pnpm, React/Vite/Wouter, Express 5, PostgreSQL/Drizzle and LENOG session authentication. No AGENTS.md or CLAUDE.md exists. Existing uncommitted external manpower changes are outside this enhancement.

DATABASE_URL and LIVE_DATABASE_URL are present and non-local; neither is verified isolated. No connection is made to either for this work. Drizzle resolves APP_DATABASE_URL first, DATABASE_URL second. Existing push-force and replace seed commands must not be used. SQL is reviewed and exercised only on a newly initialised disposable PostgreSQL cluster with synthetic records.

Initial typecheck fails in existing lenogIntegration.test.ts line 359 (unknown JSON response). Record and repair the narrow typing issue before final validation.

## Sequence and files
A. Review schemas, auth, mailer, private training uploads, employee history and RRF semantics; prepare additive `20261104_recruitment_workflow.sql` and matching `hrmsRecruitmentWorkflow.ts`.
B. Add candidate/application/document/role APIs in `recruitmentWorkflow.ts`, application locks and append-only audit events; preserve `/requests` and summary routes.
C. Implement explicit interview actions, private assessment uploads, per-interviewer evaluation and manual reminder tracking.
D. Version hiring packages and offers separately; require named, scoped CEO/signatory assignments; retain approval history and truthful communications.
E. Snapshot configurable checklists, assign departmental tasks, require joining confirmation; transactionally convert/link with explicit HR classification and code; track multi-hire RRF fulfilment.
F. Add existing-layout React Query workflow screens, dashboard/reports/settings, synthetic integration checks, typecheck/build and user/QA documentation.

## Safety and review
The migration creates new recruitment tables, indexes, constraints and append-only audit protections. It does not modify existing employee, RRF, payroll or user records. Company association is stored in a new employee-company relationship table; historical employees are not backfilled. RRF numbers remain non-unique. Deployment requires a reviewed migration and real role/checklist/template configuration. No live migration or outbound test message is authorised by these tests.

## Independent QA follow-up

An adversarial review reproduced six defects in the previous implementation and corrected them, then extended coverage to SMTP races, evidence ownership, fixed-term links, headcount reservations, local interview times and optional form fields. See the revised QA report for individual affected files and test evidence. The additional `20261104_recruitment_qa_hardening.sql` migration binds signed files to offer versions and enforces normalised employee identity uniqueness; it is exercised only on disposable synthetic databases. Browser QA now runs the actual forms through all eleven stages rather than relying solely on route smoke checks.

## Development activation follow-up

At the user’s report of the migration-required screen, the active target was verified as the workspace development database, distinct from live. On 4 November at 03:27 UTC, both reviewed additive migrations were applied after a private backup; contents of all 34 pre-existing tables were checked unchanged. Live was not modified and business roles were not assigned automatically. The guarded installation/check utility and its isolated regression test are `scripts/migrate-recruitment.mjs` and `scripts/recruitment-migration.test.mjs`.
