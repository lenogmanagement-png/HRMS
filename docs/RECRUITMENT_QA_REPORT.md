# Saved User-module signature images — follow-up QA

Required manual recruitment signing now uses the authenticated signer's saved image from the existing User-module depository. Missing/invalid images block manual signing with a clear setup message. C-Level request approval, the three recommendation signatures and previous versions display their captured images; completion PDFs support PNG and JPEG with preserved proportions. Administrator delegation uses the administrator's own image with the existing on-behalf-of attribution. Historical signatures are never replaced by a newer source image. Automatic self-approval without an image remains explicitly automatic.

**PASS:** 27 dedicated synthetic signature checks exercised the actual User-module upload API, permission/format rejection, missing-image transactional rejection, exact owner/source snapshot, immutable prior images after replacement/removal, inability to substitute a represented person's image and truthful image-free automatic approval. Chromium saved a generated JPEG through User Management, verified the request/recommendation images loaded, completed the workflow and verified image objects/JPEG encoding were present in the downloaded PDF.

Final validation: `pnpm run build` (including typecheck), 40 API unit tests, 1,939 synthetic HTTP checks, 109 existing domain regression tests, 21 historical adversarial scenarios, both seven-/eleven-stage Chromium journeys, 18 administrator-mode browser checks, 69 navigation/mobile checks and 10 stage-lock assertions — all PASS. No browser exceptions or external messages. All writes for testing were to the self-created disposable synthetic database; no real user signature was read, replaced or uploaded for QA.

Changed: recruitment signature route/readiness/snapshots, popup/history/PDF rendering, User-module help and readiness invalidation, synthetic integration/delegation/browser harness and recruitment documentation. Added `scripts/synthetic-user-signatures.mjs` and `scripts/rrf-user-signature-qa.mjs`. Existing signature-depository permissions were preserved. No migration is required; the existing immutable JSON snapshots hold the extra metadata. Production was not deployed.

---

# C-Level Approver from User Management — follow-up QA

The RRF approver dropdown now lists approved HRMS editors from the existing User module. A prior recruitment C-Level role assignment is no longer required to appoint another eligible user. The existing per-RRF approver foreign key is the explicit appointment for request approval and the final hiring recommendation signature. No global role or company-wide recruitment assignment is created.

**PASS:** 61 synthetic API checks verified selection without a prior recruitment role, both approval steps, actual actor attribution, pending/nonexistent/view-only/non-HRMS rejection, protected self-approval, unrelated-RRF denial, company visibility, register/KPI/unlinked filters and medical-document restrictions. The appointed test account retained zero recruitment role-assignment rows. The complete Chromium seven-stage journey selected this account from the dropdown and used it to approve the request and hiring recommendation.

Final verification passed: `pnpm run build` (including typecheck), 40 API unit tests, 1,924 synthetic HTTP checks, 109 HRMS domain regression tests, 21 independent adversarial scenarios, both seven-/eleven-stage browser journeys, 18 administrator-mode checks, 69 route/mobile smoke checks and the 10 stage-lock assertions. No unhandled browser exceptions or external messages. Tests used only the disposable synthetic PostgreSQL cluster.

Changed: `artifacts/api-server/src/routes/rrfWorkflow.ts`, `artifacts/api-server/src/lib/recruitmentAccess.ts`, `artifacts/data-app/src/components/rrf-workflow-dialog.tsx`, synthetic integration/browser harness and recruitment documentation. Added `scripts/rrf-user-approver-qa.mjs`. No database migration, user-role update or data refresh was required. The development API was refreshed; production was not deployed.

---

# Process button and sequential stage locks — follow-up

Replaced the register's pencil action with a labelled **Process** button. Future stage boxes are natively disabled, have `aria-disabled`, a lock icon and a blocked-click guard. Their form content is not reachable. A new RRF exposes only stage 1; an existing request exposes stage 2 after creation, and stage 3 only after HR acknowledgement. Stages 4–7 use the selected candidate's current server stage rather than the RRF's highest historical stage, including candidate switching and second-interview returns. Completed stages remain available for review. Admin edit mode has no exemption from the locks. Backend transition safeguards remain unchanged.

Updated files: `artifacts/data-app/src/pages/hrms-recruitment.tsx`, `artifacts/data-app/src/components/rrf-workflow-dialog.tsx`, `scripts/rrf-seven-stage-browser.mjs` and the user guide/QA report. No migration or database writes are required. Browser coverage opens the request through Process and checks disabled states and blocked stage clicks throughout the journey and across candidate switches. Validation passed: `pnpm run build` (including typecheck), 1,880 synthetic HTTP checks, 109 domain regression tests, both seven-/eleven-stage Chromium journeys, 18 administrator-mode browser checks and 69 navigation/mobile smoke checks. The seven-stage journey additionally passed 10 sequential/candidate-specific lock assertions, including attempts to click every locked stage. No unhandled browser exceptions.

---

# Administrator edit mode — follow-up QA (4 November 2026)

Latest authorised change: **Super Admin and HR Super Admin can explicitly act and sign on behalf of assigned recruitment users**, using a button immediately beside top-bar Refresh on Recruitment Requests. An additional popup control supports changing the represented person without closing the RRF. This is an explicit, audited exception to the earlier normal-mode approval policy.

| Check | Result |
| --- | --- |
| Super Admin and HR Super Admin eligibility; ordinary-user/forged-header rejection | PASS — actual authenticated role checked on the server. |
| Reason, target status/edit permission, company/department/assignee and stage gates | PASS — invalid, unrelated and read-only targets cannot approve; mandatory stages remain effective. |
| Request approval, HR acknowledgement and all three recommendation signatures on behalf of assigned users | PASS — synthetic API workflow, including revision and fresh signatures. |
| Immutable attribution and idempotency | PASS — actual administrator remains actor; represented user/reason are recorded; another actor or delegation context cannot replay the same key. |
| Stored signature image | PASS — uses administrator's own image; never copies the represented person's signature. |
| Header placement and popup switching | PASS — actual Chromium tests verified the button immediately follows Refresh, plus nested role switching without closing the RRF. |
| Mode-off and navigation reset | PASS — client state is memory-only, delegation disappears when disabled or leaving Recruitment Requests; normal-mode candidate access remains restricted. |
| Existing seven-stage and historical eleven-stage workflows | PASS — synthetic API and browser regression runs; existing HRMS domain checks retained. |

Validation: **53 administrator-delegation API checks**, **18 Chromium administrator-mode checks**, existing **291 seven-stage checks**, **21 independent historical adversarial scenarios**, **109 HRMS domain regression tests**, and **40 API unit tests**. `pnpm run typecheck`, `pnpm run build` and `git diff --check` passed. Browser tests exercised the actual shipped top-bar/popup controls against a disposable synthetic database. Initial test-harness failures (fixture ID collision, hidden mobile-label matching and standalone CDP Network setup) were corrected and the relevant checks rerun. No real user/candidate approvals or external messages were created for testing.

No database migration is required: existing immutable JSON signature/event snapshots hold the extra attribution. No database records, user roles or assignments were changed during development activation. The API was refreshed and API/web health endpoints returned HTTP 200. Production was not deployed.

Added files: `artifacts/api-server/src/lib/recruitmentDelegation.ts`, `artifacts/data-app/src/lib/recruitment-admin-mode.ts`, `artifacts/data-app/src/components/recruitment-admin-mode-button.tsx`, `scripts/rrf-admin-delegation-qa.mjs`, `scripts/rrf-admin-delegation-browser.mjs`.

Updated: recruitment access/route checks and snapshots, layout, recruitment client/dialog, isolated integration/browser harness and recruitment documentation. Mode applies to existing seven-stage RRF actions; new/adopted requests and setup changes use normal identity. Real SSO-provider exchange and real stored signature images remain outside this synthetic verification.

---

# RRF seven-stage revision — QA report (4 November 2026)

The latest requested operating model is **seven stages directly inside Recruitment Requests**, with one Site Allowance. This section is the current release review. The retained eleven-stage report below describes historical workflow support, not the new primary process.

## Stage verification

All integration tests use a freshly initialised, disposable loopback PostgreSQL cluster containing synthetic records. Chromium runs the built application against that same isolated API, with test-only authenticated actors supplied by the harness. No test modifies the workspace/live database or sends external messages.

| Stage | API | Chromium | Evidence |
| --- | --- | --- | --- |
| 1 — Create RRF | PASS | PASS | Actual requester, scoped company/department, explicit C-Level, non-unique RRF numbers; left-side seven-stage navigation. |
| 2 — C-Level and HR | PASS | PASS | Wrong/unassigned approvers rejected, return/revision/fresh approval, explicit C-Level self-approval, separate mandatory HR acknowledgement. |
| 3 — Candidates/documents | PASS | PASS | Multiple applications per RRF; existing candidate reused on another RRF. Latest verified CV/application form gates selection. Real private upload/download and verification. |
| 4 — Interview | PASS | PASS | Requester selection, HR scheduling, Malaysia/local-to-UTC handling, future-time restriction, HR Interviewed action and requester recommendation selection. Persistent in-app notifications. |
| 5 — Recommendation/signatures | PASS | PASS | One result, designation/salary/date/allowances/terms, exactly one Site Allowance; named reviewer and three sequential actual-user signatures. Immutable versions, revision/fresh signatures; KIV/reactivation and second interview verified by API. |
| 6 — Onboarding | PASS | PASS (FTE) | Company/department FTE/ICS checklist templates, explicit HR mapping, mandatory ICS end date, evidence/Not Applicable rules, blocked incomplete checklist and actual joining. ICS path additionally verified by API. |
| 7 — Finalise | PASS | PASS | Transactional employee create/link, exactly one employment-history record, repeated finalisation, two hires under one RRF, remaining vacancies, completion report, actual PDF download and Staff Directory link. Existing employee link additionally verified by API. |

## Security and regression findings corrected

- `recruitmentAccess.ts`: an explicitly named reviewer could open their notification but their RRF was absent from the register. Read scope now includes their assigned RRF without granting unrelated company access.
- `rrfWorkflow.ts`: approval actions validate current state, company/department assignments and actual identities. Admin status cannot sign for C-Level or reviewer. Strict action schemas reject caller-supplied approval identities/timestamps; generic RRF PATCH/DELETE and historical application mutation endpoints reject new workflow records.
- `rrfWorkflow.ts`: salary/package fields are available to recorded business parties; administrators receive no candidate details by virtue of administration alone. Identity/medical downloads and identity processing require sensitive grants. Ordinary profiles omit document bytes, and NRIC is redacted for non-sensitive HR. Reports omit NRIC and document bytes.
- `rrfWorkflow.ts`: upload transactions re-read the candidate after locking the parent RRF and use the locked version, preventing a delayed upload from changing a finalised record or overwriting a newer version counter. Verification cannot replace an existing verification record.
- `hrmsDashboard.ts` and `work-location-breakdown.ts`: partially fulfilled new RRFs expose remaining headcount for open-vacancy totals while preserving original requested headcount and historical RRF metrics. Synthetic tests verify one remaining head after the first of two hires.
- `rrf-workflow-dialog.tsx`: candidate-specific forms remount on candidate changes so unsaved salary/employee details cannot carry into another candidate's form. Managed RRFs show their stage in the register and hide legacy deletion; the backend independently rejects deletion.
- `rrfWorkflow.ts`: database conflict responses are sanitised; SQL parameters and sensitive values are not returned to clients. Checklist archival records the actual actor and timestamp. Immutable recommendation/signature/event/report triggers reject edits.

## Commands and results

- `pnpm run typecheck`: PASS, database library/API/data app.
- `pnpm run build`: PASS. Existing Vite source-map, mixed XLSX import and bundle-size warnings remain non-fatal.
- `pnpm --filter @workspace/api-server test`: PASS, 40 tests.
- `RRF_SEVEN_STAGE=1 RECRUITMENT_INDEPENDENT=1 RECRUITMENT_BROWSER=1 RECRUITMENT_REGRESSION=1 node scripts/recruitment-workflow.integration.mjs`: PASS: 1,850 counted HTTP checks, including 291 seven-stage checks; 21 independent historical adversarial scenarios; 109 domain regression tests; Chromium seven-stage journey with 10 actual form submissions, uploads, signatures and PDF download; historical eleven-stage journey with 27 forms; 66 route/mobile smoke checks. No unhandled browser exceptions.
- `node --test scripts/recruitment-migration.test.mjs`: PASS, isolated installation, reapplication, backup permission, original-data preservation, unsafe-target/conflict refusal and legacy upgrade checks.
- `node --test scripts/development-workflows.test.mjs`: PASS, 2 actual concurrent API/Vite launch and owner-handover tests.
- `node scripts/freelance-payroll-pdf.test.mjs`: PASS, existing payroll PDF regression.
- `git diff --check`: PASS.

Historical regression includes Employee Directory/history, original RRF register/APIs/KPIs, Dashboard, Training/Training Directory, Satisfaction, HR Administration and payroll. The historical eleven-stage browser journey still exercises 27 workflow forms and its separate CEO/offer-signatory checkpoints.

## Migration and activation

Added `lib/db/migrations/20261104_rrf_seven_stage_workflow.sql`: eight additive RRF process tables, indexes/FKs/immutability triggers, checklist archive attribution and application process-version discriminator. No existing records, global roles or RRF numbers are rewritten. The prior two recruitment migrations remain required.

The active API endpoint was verified to use the same **helium workspace development database**, NODE_ENV=development, distinct from LIVE_DATABASE_URL. The guarded installer applied the new migration at approximately **06:12 UTC** after saving a private mode-0600 PostgreSQL backup. Original columns/rows in **all 56 pre-existing tables** were checksummed and verified unchanged within the installation transaction. The new eight tables are present; normalized-identity conflict count is zero. No business roles were seeded and no outbound messages were sent. The API process was refreshed; production/live were not modified.

Private backup: `.local/database-backups/before-recruitment-2026-11-04T06-12-13.305Z-a0f9e38b-001a-42c4-a98f-6be5d94c55b3.dump` (ignored by Git).

## Required configuration and limitations

- Administrator must assign the actual Requester, C-Level and HR accounts by company/department, and explicitly authorise sensitive HR access. HR/admin must create the real FTE/ICS checklist definitions. No identities or business authority are invented automatically.
- HR supplies/confirms an employee code and the explicit FTE/ICS classification. Existing employees with inconsistent identity/history need reconciliation through Staff Directory before linking; the workflow does not silently rewrite employment history.
- Current seven-stage notifications are in-app. No email/WhatsApp/ODOS dispatch occurs. Real SMTP delivery, provider SSO exchange, real user signature images and external services: **NOT TESTED**.
- The latest requested seven-stage procedure has no independent offer-letter/signatory/acceptance stage. Those remain part of historical eleven-stage applications only. The new process's approval is the three-signature interview recommendation.
- Uploaded file checks validate size/content/extension/MIME but do not provide antivirus scanning. Production storage backup, retention policy, operational routing and legal wording still need the organisation's review.
- Before production release, administrators must review/apply the additive migrations with a production backup/maintenance plan, configure routing/checklists, confirm signature authority and approve the new operating procedure. A development build and development migration are not a production deployment.

## Files for this revision

Created: `lib/db/src/schema/hrmsRrfWorkflow.ts`, `lib/db/migrations/20261104_rrf_seven_stage_workflow.sql`, `artifacts/api-server/src/routes/rrfWorkflow.ts`, `artifacts/data-app/src/components/rrf-workflow-dialog.tsx`, `artifacts/data-app/src/components/rrf-workflow-tools.tsx`, `artifacts/data-app/src/pages/rrf-checklists.tsx`, `scripts/rrf-seven-stage-qa.mjs`, `scripts/rrf-seven-stage-browser.mjs`.

Integrated changes: schema exports/application process discriminator; API router mounting, RRF access/list/mutation guards and historical workflow guards; frontend register/API types/routes/navigation/work-location counts; migration installer and isolated test/browser harness; the four recruitment documentation files. Existing unrelated working-tree changes were preserved.

---

# Archived eleven-stage review and activation history

# LENOG recruitment — independent QA and remediation

Review date: 4 November 2026.

**Installation update (03:27 UTC):** After the isolated QA review, both reviewed migrations were installed on the verified workspace development database. A private backup was taken and all 34 pre-existing tables were verified unchanged. Live was not modified. Earlier statements below about no target-database writes describe the QA phase; the installation follow-up is recorded at the end.

 Scope: the current working tree, including the existing RRF register, all eleven recruitment stages, permissions, documents, communications, employee integration and regression behaviour. This report supersedes the earlier implementation self-check.

## Verdict

**PASS for the tested eleven-stage workflow after remediation, with the release gates and untested external dependencies listed below.** The previous version did not pass the adversarial review: six newly written scenarios failed before corrections. Those scenarios now pass, together with the additional security, concurrency, document, KPI and browser checks.

This is validation of the code on synthetic data. It does not certify a production deployment, real SMTP delivery, real candidate signatures or the live SSO-provider flow.

## Data safety and test isolation

The configured DATABASE_URL and LIVE_DATABASE_URL were present, non-loopback and not verified as isolated; APP_DATABASE_URL was absent. Their values were not printed and neither database was connected to, migrated, reset, truncated, replaced or seeded during this review. Drizzle configuration and connection precedence were inspected read-only.

The integration runner creates its own temporary UTF-8 PostgreSQL cluster, on an available loopback port, with a distinct `recruitment_qa` database owner. It creates only synthetic users, companies, employees, RRFs and candidates; email addresses use `example.test`. The actual Express routers and Drizzle schemas run against that database. Test authentication is injected in the harness only; production LENOG authentication is unchanged. A network-free mail substitute supports unconfigured, successful, failed and delayed SMTP responses. No real SMTP, WhatsApp or ODOS messages were sent. Teardown destroys only this self-created test cluster.

The browser uses the built React application served from a private copy of the finished build and the same synthetic API. One intermediate browser run failed because a simultaneous build temporarily removed the files being served; the harness was corrected to serve a stable snapshot, and the complete browser journey was repeated successfully.

## Final test results

| Command / check | Result |
| --- | --- |
| `pnpm run typecheck` | PASS: database library, API server and data app. |
| `pnpm run build` | PASS: API and Vite production bundles. Existing source-map diagnostics, mixed XLSX import and bundle-size warnings remain non-fatal. |
| `pnpm --filter @workspace/api-server test` | PASS: **40 tests**, 0 failed. Includes stage/approval input checks, document validation, dates and timezone-aware interview-day reminders. |
| `RECRUITMENT_INDEPENDENT=1 RECRUITMENT_BROWSER=1 RECRUITMENT_REGRESSION=1 node scripts/recruitment-workflow.integration.mjs` | PASS: **1,598 counted checks** in the HTTP integration suite; **21 independent adversarial scenarios**; **109 existing domain tests**, 0 failed/skipped; actual Chromium execution described below. |
| Chromium navigation and responsive checks | PASS: **51 page/navigation checks**, including workflow routes, profile, mobile viewport and a blocked incomplete submission; no unhandled browser exceptions. |
| Chromium complete workflow | PASS: **all 11 stages through actual React forms**, **27 workflow-form submissions**, candidate registration, file upload/verification, generated offer PDF and role switching. |
| `node scripts/freelance-payroll-pdf.test.mjs` | PASS: existing synthetic payroll PDF totals, approvals, pagination, repeated headers and page numbers. |
| `node --test scripts/development-workflows.test.mjs` | PASS: **2 tests** for actual concurrent API/Vite launches, duplicate shutdown and owner takeover, using temporary ports and an unreachable local database URL. |
| `git diff --check` | PASS. |

The HTTP counter includes request status checks and explicitly counted state assertions; it is not a claim that each check is an independent end-to-end scenario. Browser navigation counts include the role-specific page reloads used by the complete journey.

## Stage-by-stage matrix

PASS means the stated paths were executed on synthetic data. External/provider/human verification boundaries are listed separately rather than inferred from a successful build.

| Stage | Result | Executed evidence |
| --- | --- | --- |
| 01 — CV and application documents | PASS | Browser registers a candidate/application and uploads/verifies both required documents. Direct submit without them is blocked. A replacement unverified CV invalidates the completeness gate even when the previous version was verified. Private download reproduces the uploaded bytes and requires authentication. |
| 02 — HR screening | PASS | Browser records screening date, qualifications, experience, comments and HOD assignment. API not-shortlisted path retains the reason and closes only the application; the RRF remains open. |
| 03 — HOD review and interview proposal | PASS | False Reviewed and empty rejection remarks are rejected. Named HOD submits schedule, mode and interviewers. Default duration is 60 minutes. Rescheduling retains the earlier proposal/review and creates a new current schedule. Browser verifies Malaysia-local 12:00 remains 12:00 on re-render and is stored as 04:00 UTC with its timezone. |
| 04 — HR acknowledgement and invitation | PASS | Confirmation before acknowledgement is blocked. Unconfigured SMTP remains pending and does not advance the stage or mark an offer issued. Browser submits an invitation through simulated SMTP, then confirms it with no mandatory manual-evidence field. Manual confirmation is also exercised. SMTP submission is never labelled delivered. |
| 05 — Assessments and reminder | PASS | Missing PAEI and missing DISC each block advancement. Browser uploads/verifies both and records completion. Manual reminder evidence is recorded; timezone-boundary tests verify the interview-day rule. No scoring formula is applied and WhatsApp is not sent automatically. |
| 06 — Interview evaluations and outcome | PASS | Assigned interviewer completes the browser evaluation. A separate two-interviewer API case blocks the HOD decision until both evaluations exist. Hired advances to recommendation without creating an employee; KIV remains searchable, HR reactivation is audited, and unsuccessful closure preserves evaluations. |
| 07 — Hiring recommendation and CEO | PASS | Complete itemised package, HR check and specifically designated CEO approval executed. Approval before HR checking is rejected. Return/revision creates a new recommendation version and requires fresh checking/approval. Approver IDs and timestamps come from server/authenticated actor records; spoof fields and an undesignated administrator are rejected. Approved content/history cannot be overwritten. |
| 08 — Offer and signatory | PASS | Browser generates an offer PDF from the approved package; extracted PDF text confirms company, position, basic salary, allowance, employment type, work location and joining date. A separate signatory approval is required. The CEO cannot sign merely because they also hold an unassigned signatory responsibility. Return/revision/resubmission and pre-approval issuance rejection are exercised. Expired queued offers cannot be sent or manually issued. |
| 09 — Acceptance and pre-employment | PASS | Awaiting, accepted, declined and withdrawn-before-acceptance paths executed. Acceptance requires the latest verified signed letter explicitly linked to the current issued offer version. Reusing a signed superseded letter is rejected. Identity/academic verification gates onboarding; replacing a verified identity file invalidates that verification. Sensitive medical upload, verification and authenticated download permissions are exercised. |
| 10 — Onboarding | PASS | Browser assigns and completes IT, Administration and HR tasks under the departmental identity. Separate tests enforce evidence ownership/completion, conditional PPE/plant categories, mandatory template tasks and HR-only documented Not Applicable. Missing tasks, missing joining confirmation and future joining dates are rejected. Overdue notification generation is idempotent for the day. |
| 11 — Closure and employee master | PASS | Browser creates an employee only after joining/tasks are complete, with explicit confirmed code, classification and identity. Concurrent/repeated conversion creates exactly one employee and initial history. Existing FTE and corrected ICS links retain one current history period; missing fixed-term details and inconsistent history are blocked. An explicit Intern mapping with end date is exercised. Normalised duplicates are blocked across recruitment, Employee Directory and raw database writes. |

## Independent security and correctness findings

The first six rows below were demonstrated with failing regression scenarios on the previous code before remediation. Later rows include further code-review findings corrected and covered by targeted tests. Every listed correction has a passing relevant retest; no live-data repair was performed.

| Finding / affected files | Cause | Correction and retest |
| --- | --- | --- |
| **Cross-company recruitment data in the general dashboard** — `artifacts/api-server/src/routes/hrmsDashboard.ts` | RRF endpoints were scoped, but the general dashboard’s hiring queries returned other companies’ RRF names/details and aggregates. | All RRF-based hiring queries now use the same company/department scope. Other-company and department-restricted fixtures verify that the dashboard and register agree. Workforce/training/satisfaction permissions are unchanged. |
| **Department contact search oracle** — `artifacts/api-server/src/routes/recruitmentWorkflow.ts` | Candidate email was searchable before the response was redacted for a task-only assignee. | Search uses only fields that the caller can read. Task-only application data uses a limited projection. Searching the hidden candidate email no longer reveals a matching row. |
| **Compound sensitive-role bypass** — workflow router and `artifacts/data-app/src/pages/recruitment-workflow.tsx` | A sensitive CEO grant could enlarge a separate non-sensitive HR grant even when that user was not the designated CEO. | Sensitive HR operations require sensitivity on the matching HR grant. CEO reads require the matching sensitive CEO grant and actual designation. Read/write permissions are separate in the UI. Identity/medical denial and positive HR/designated-CEO tests pass. |
| **Candidate copying through minimal access** — workflow router | A task-only assignee who held HR elsewhere could reuse the candidate ID and expose the full contact record in a new company. | Reusing a candidate requires an HR grant over an existing source application. The cross-company copying attempt is rejected; authorised repeat applications remain supported. |
| **Old signed offer accepted a revised letter** — workflow router, `lib/db/src/schema/hrmsRecruitmentWorkflow.ts`, QA hardening migration | Signed documents were linked only to the application, not to the offer version. | Signed uploads are bound server-side to the currently issued offer. Acceptance checks that immutable FK and latest verified document. A previously signed version fails after offer revision; the association cannot be rewritten. |
| **Empty normalised identity** — workflow router | A string such as `---` passed raw length validation and normalised to empty during conversion. | Conversion validates the normalised identity before locking/writing. Direct conversion with that value fails without creating an employee/history. |
| **Evidence reference laundering** — workflow router | A department user could attach another department’s same-application evidence ID, making it downloadable through their own task. | Non-HR users may reference evidence they uploaded or that is already assigned to their task. The attempted reassignment and subsequent download both remain denied. |
| **Fixed-term/history/entity bypass on employee linking** — workflow router | Link mode checked classification/identity but did not revalidate required fixed-term data or consistency of the current engagement/known entity associations. | Existing employee validation, current-history consistency and HR authority over other associated companies are required. Invalid ICS/history/entity cases fail; explicit authorised correction/link retains one history period. |
| **Cross-writer duplicate identity** — `lib/db/src/schema/employees.ts`, QA hardening migration | Recruitment normalised identity values, while the existing database uniqueness check distinguished case/spacing/hyphen variants accepted by other employee writers. | Additive normalised unique index protects every writer. Employee Directory returns 409 for a variant duplicate. Synthetic conflicting legacy rows make migration installation fail transactionally without rewriting/removing them. |
| **Duplicate/concurrent SMTP work** — workflow router | Multiple offer-send jobs could be queued, and two communication rows for one application could both enter sending. | Duplicate pending offer jobs and simultaneous application sends are blocked. Simulated failure/retry preserves stage/approval state and sends the approved PDF attachment only on an explicit retry. |
| **Late SMTP response overwrote manual outcome** — workflow router | A delayed transport result could overwrite a manually reconciled communication/application after a candidate decision. | Each send has an attempt token. Finalisation checks the current state/token; a late result is audited without changing the reconciled application or outcome. Deferred-send/concurrent reconciliation test passes. |
| **Queued expiry/current-version bypass** — workflow router | Expiry/current-target checks at preparation alone did not protect a later send or manual reconciliation. | Both transmission and successful reconciliation validate the current proposal/approved offer and expiry. Stale/expired queued work does not send or advance. |
| **Local interview time shifted on re-render** — recruitment page | A datetime-local control was repopulated with a UTC string while new edits were parsed in local time. | Local calendar components are rendered. Browser timezone is captured in the proposal, reminder gating/text use it, and UTC-boundary unit tests plus the Malaysia browser case pass. |
| **Optional form input became required** — recruitment page | An absent JSON-schema `required` array produced `undefined`, activating the component’s default `required=true`. | Optional properties explicitly default to false. Browser completes SMTP confirmation without artificial manual evidence and creates a new candidate without an existing-candidate ID. Controls now have associated labels/names for actual form interaction. |
| **One candidate could reserve multiple heads in one RRF** — workflow router | Headcount counted accepted application IDs without checking the underlying candidate. | Acceptance checks candidate identity under the RRF row lock. A second application for that candidate cannot reserve a second head; different candidates still fulfil a multi-head request. |
| **RRF and directory employment vocabularies could be confused** — `lib/db/src/schema/hrmsRecruitment.ts` | The RRF field was not using its declared Contract/Permanent input enum. | RRF writes validate that nullable enum. Directory classification remains an explicit, confirmed FTE/ICS/Intern decision with mapping reason and fixed-term validation; it is not inferred from the RRF. A direct RRF write of FTE is rejected. |
| **Validation/audit reliability** — workflow router | Malformed encoded filenames could become a 500; transaction-start timestamps and unordered events were weaker than actual locked-action times/order. | Filename errors return 400; action/audit stamps are recorded after locking and turnaround lookup orders events. Spoofed approval fields, stale versions, duplicate idempotency keys and immutable-history writes are tested. Authenticated recruitment responses use no-store. |
| **Browser test served changing build files** — `scripts/recruitment-workflow.integration.mjs` | The harness served dist directly while another build removed/replaced it. | Browser testing copies the finished build into the private temporary directory. The complete browser journey was rerun successfully against the snapshot. This was a harness failure, not a recruitment transition defect. |

## RRF, headcount and existing-system regression

- Existing GET/POST/PATCH/DELETE RRF routes and summary/unlinked endpoints retain their paths. Synthetic CRUD, duplicate RRF numbers, scoped reads/writes, linked-record guards and administrator access to unattributed legacy records pass.
- Candidate, application, RRF and employee remain distinct. Existing candidate IDs can be reused by authorised HR for a new application. RRF linkage uses the primary key; no unique constraint was added to the RRF number.
- Separate applications for two candidates complete one two-head RRF. Accepted headcount and joined/converted fulfilments remain distinct; each has its own employee link. Repeated conversion does not add fulfilment/history/employee rows.
- Existing single-employee/name fields are preserved and conservatively counted as legacy fulfilment. RRF status/close-date history is not silently replaced. An open request closes at accepted headcount, preserving the existing pipeline KPI semantics; acceptance itself does not create an employee.
- Exact synthetic KPI expectations verify status totals, department totals, level totals, one overdue Open request, on-hold exclusion from overdue, a 10-day average fill time, completed heads versus requisition count, undated completed exclusion from annual series and separate undated count. Company/department restrictions apply to both the RRF register and general dashboard hiring section.
- Existing Employee Directory, HRMS Dashboard, Training Directory/courses/sessions, Satisfaction rounds, HR Administration payroll and admin-user read endpoints pass synthetic HTTP regression checks. The 109 existing domain tests and existing payroll PDF test pass. Full manual browser regression of every unrelated legacy module was not performed.

## Document, approval and communication retention

CV/application, PAEI/DISC, offer/signed-offer, pre-employment and task-evidence records remain private. Metadata APIs do not include document bytes. Download tests verify authenticated access, role/company/document sensitivity restrictions, attachment disposition, no-store and byte fidelity. Content/type/name/size guards reject invalid samples; no file is placed in public assets.

SQL tests reject changes to audit events, approvals, approved recommendation content, offer content, document bytes and the signed document’s offer association. Returned/resubmitted recommendation/offer versions remain readable in their histories. Current approval timestamps and actor IDs are server-recorded; broad administration does not silently replace the designated CEO or signatory.

SMTP-unavailable, simulated rejection, retry, successful submission, concurrent sends, expiry and interrupted/manual-reconciliation paths were executed without a real mail transport. `submitted_to_smtp` records submission only; no delivered status is inferred. Manual handover/invitation evidence remains distinguishable from SMTP submission. WhatsApp click-to-chat remains manual; the tests do not open an external WhatsApp session.

## Changes and migrations from this QA review

Production code reviewed/corrected:

- `artifacts/api-server/src/routes/recruitmentWorkflow.ts`
- `artifacts/api-server/src/routes/hrmsDashboard.ts`
- `artifacts/api-server/src/routes/hrmsRecruitment.ts`
- `artifacts/api-server/src/lib/recruitmentWorkflow.ts`
- `artifacts/data-app/src/pages/recruitment-workflow.tsx`
- `lib/db/src/schema/hrmsRecruitmentWorkflow.ts`
- `lib/db/src/schema/hrmsRecruitment.ts`
- `lib/db/src/schema/employees.ts`

New/extended verification: `scripts/recruitment-independent-qa.mjs`, `scripts/recruitment-browser-e2e.mjs`, `scripts/recruitment-browser-smoke.mjs`, `scripts/recruitment-workflow.integration.mjs`, and `artifacts/api-server/src/lib/recruitmentWorkflow.test.ts`. README, implementation plan, workflow specification and user guide were updated to match the corrections. Unrelated external-manpower/document-submission changes already in the tree were preserved.

Added migration: **`lib/db/migrations/20261104_recruitment_qa_hardening.sql`**, to follow the original `20261104_recruitment_workflow.sql`. It adds the nullable signed-document offer FK/association protection and the normalised employee identity unique index. Old documents and employee identities are not backfilled or rewritten. Both migrations were applied successfully only in disposable synthetic databases. **Neither was applied to the configured development/live databases.**

The hardening migration includes a read-only conflict-count preflight. Production installation must stop if legacy normalised identities conflict; approved HR reconciliation is required rather than deletion, replacement, force-push or reset. Index creation can block writes and requires an approved maintenance window. A previously uploaded but unaccepted signed letter with no offer association needs a fresh verified version; the migration does not guess its legal meaning.

## NOT TESTED and outstanding limits

| Area | Result / boundary |
| --- | --- |
| Real LENOG SSO-provider/cookie flow | NOT TESTED against the live identity provider. Existing authentication/middleware were reused; synthetic actor attribution, unauthenticated rejection and view-only controls were executed. |
| Real SMTP mailbox acceptance/delivery | NOT TESTED. Only the communication state machine and attachment flow used the network-free transport substitute. Production mailbox/provider validation remains required; submission is not delivery. |
| Real candidate signatures, medical content and legal offer wording | NOT TESTED with real personal records. Human HR/signatory verification is part of the operating procedure. Generated structured PDF contents were tested; uploaded PDF legal semantics/signature authenticity are not automatically proven. |
| Positive Office-application interoperability and malware inspection | NOT TESTED end-to-end in Word/Office. Header/type guards exist, but are not an antivirus service. Real private PDF viewing/signature tooling needs staging/user acceptance checks. |
| Accepted-offer cancellation/reversal after acceptance/onboarding | Not a supported reversal action. The API protects immutable acceptance history; HR must use an approved reconciliation/cancellation process. The tested withdrawn decision is before acceptance. |
| Legacy rehire, incomplete engagement history or ambiguous existing identity | Deliberately blocked for HR reconciliation in Employee Directory. No automatic historical-period rewrite or employee merge is claimed. |
| Company isolation outside recruitment | Existing workforce/Employee Directory/training/satisfaction access remains under its original HRMS permissions. Recruitment/RRF/hiring-dashboard isolation was tested; an enterprise-wide tenancy retrofit is outside this review. |
| Scheduled overdue sweep | Manual attributed, idempotent in-app sweep tested. No recurring production scheduler or external reminder provider was configured. |
| Target database migration, production load and complete accessibility audit | NOT TESTED on the potentially real database; no deployment occurred. Production-scale load and a complete accessibility audit were not performed. |

Before release, an administrator must approve backups/migration/preflight results, apply the migrations on the correct target, configure explicit company/department responsibilities and company/type templates, and validate production SSO, offer wording/PDF review, SMTP and operational ownership. Passing synthetic tests does not replace those release checks.

## Follow-up: install the missing development migrations

The reported migration-required screen was traced to the active API’s workspace database: all 22 recruitment tables were absent. Read-only checks established that the target matched the running non-production API, used the known Replit development host recognised by the repository’s existing database tooling, differed from LIVE_DATABASE_URL, and had zero normalised-identity conflict groups. No live connection was opened.

Added `scripts/migrate-recruitment.mjs`: default `--check` is read-only; `--apply` refuses production mode, non-development hosts and a target matching the live endpoint. It creates a private custom-format backup, takes bounded transactional locks, applies the reviewed SQL atomically and compares existing row counts/content digests before commit. Comparisons project the original columns, so additive nullable columns do not falsely count as changed historical records. Partial installations/conflicts fail closed. It does not seed records, assign business responsibilities or send messages.

`node --test scripts/recruitment-migration.test.mjs` passed against a self-created synthetic cluster. Coverage includes read-only preflight, production refusal, private backup permissions, initial installation, repeat installation, upgrading a base installation containing existing documents, preservation of document content, and refusal of conflicting identities without migrating or rewriting their rows.

Executed `node scripts/migrate-recruitment.mjs --apply` on the verified workspace development target at 03:27 UTC. Both `20261104_recruitment_workflow.sql` and `20261104_recruitment_qa_hardening.sql` committed successfully: 22 recruitment tables installed; **all 34 existing tables verified unchanged**. Backup: `.local/database-backups/before-recruitment-2026-11-04T03-27-08.876Z-26a77c29-3a1d-4bca-8ea0-9ef1d5fd8ceb.dump` (owner-only 0600, non-empty and Git-ignored).

Post-install checks: 22/22 recruitment tables present, signed-offer reference column and normalised identity index available, zero identity conflict groups, zero candidate applications and zero workflow assignments. Schema smoke queries return no missing-table/column errors. API health and frontend return 200; unauthenticated workflow access remains 401. No real candidate/employee messages were sent and no responsibilities were inferred from existing global/management roles. A real super administrator must configure company-scoped workflow responsibilities and templates before operational use. Production/live installation remains a separate release operation.
