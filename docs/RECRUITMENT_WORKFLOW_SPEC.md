# User-module signature image integration

Manual seven-stage RRF approval/signing reads the authenticated actor's `user_signatures` row from the existing User module and validates it with the shared PNG/JPEG validator. Required manual signing rejects missing/invalid images transactionally, without advancing status, inserting a signature or consuming a workflow version. The profile returns only the actual actor's signature-readiness boolean; the User-module depository remains under its existing permissions.

Immutable signature snapshots preserve the image, owner user ID, source update timestamp, actor name/title, signing date and any administrator delegation. Current and historical recommendation versions and request approvals render their captured images. Completion PDFs embed PNG/JPEG images at the correct aspect ratio. Later source-image changes/removal leave existing snapshots unchanged. No company chop or another person's signature is substituted. Existing automatic C-Level self-approval remains automatic and may truthfully have no image; historical blank approvals are not backfilled.

No schema migration or new authentication/signature store is introduced.

# C-Level appointment from User Management

The RRF C-Level Approver dropdown uses approved accounts from the existing `users` master, filtered for HRMS edit eligibility. Selecting the user writes the existing `rrfFlows.approverId`, which is the explicit appointment for that RRF and its stage-5 hiring recommendations. No preliminary C-Level responsibility assignment is needed, no new authentication table is introduced, and no company-wide/global assignment is created automatically.

The appointed person can find and read only their assigned RRFs (plus any independently authorised existing scope), receive task notifications, approve/return the request and sign the final hiring recommendation. Server-side record access, register/KPI filters and configuration company visibility include that specific appointment. Identity/medical access still requires separate sensitive responsibility grants. Other C-Level users cannot approve a request merely because they have a broad role. Invalid, pending, rejected, view-only and non-HRMS accounts cannot be newly selected. Self-appointment without an existing matching C-Level responsibility is rejected; configured C-Level self-approval remains unchanged.

No migration is required; the existing user foreign key and immutable approval/event history are reused. Existing request appointments are preserved.

# Current workflow — seven stages inside each RRF

The seven-stage operating model below supersedes the previous eleven-stage model for newly created RRFs. It does not rewrite historical applications. The seven-stage API is `/api/hrms/recruitment/rrf-workflow`.

| Stage | Owner | Required server-side gate |
| --- | --- | --- |
| 1 — Create request | Requester | Company, department, position, work location, headcount, RRF employment type, date and explicitly assigned C-Level. Actual authenticated requester recorded. RRF number remains non-unique. |
| 2 — Approval and acknowledgement | Department C-Level, then HR | Explicit scoped C-Level signature; only the same authenticated C-Level requester qualifies for auto-approval. HR acknowledgement remains mandatory. Returned requests need revision and fresh approval. |
| 3 — Candidates and documents | HR, then requester | Multiple candidate applications linked by RRF primary key. Latest CV and Employment Application Form must be uploaded and HR verified before the requester selects an interview. Other permitted files can be added. |
| 4 — Interview | HR, then requester | Future schedule, duration, mode, venue/link and time zone. Notify requester/C-Level in-app. HR cannot mark Interviewed before the scheduled time. Requester selects an interviewed candidate for recommendation. |
| 5 — Recommendation and signatures | Requester → named reviewer → assigned C-Level | One result: KIV, second interview or to be employed. Outcome, recommendation, designation, RM salary, commencement, one site allowance, transport, relocation and other terms. Immutable versions; three sequential authenticated signatures. A return requires comments; a new version requires fresh signatures. |
| 6 — Onboarding | HR | Explicit FTE/ICS selection and matching active company/department checklist; no automatic Contract/Permanent mapping. Required items/evidence or documented Not Applicable. HR confirms actual joining; ICS requires contract end date. |
| 7 — Finalise | HR | Explicit confirmation; transactionally create or link employee, preserve initial/current employment history, normalised identity uniqueness, code validation, employee-company relationship and RRF multi-hire capacity. Immutable completion report and audit history. Repeated requests cannot create another employee. |

KIV remains in the RRF's candidate selector and can be reactivated with a reason by HR/requester. Approved second-interview outcomes return that candidate to scheduling, retaining all previous rounds and recommendation signatures. Unselected candidates do not close the RRF. Different candidates may occupy different stages simultaneously; the left navigation shows the highest unlocked RRF stage and each candidate displays its own stage/status.

Salary/package visibility belongs to the requester, scoped HR, designated C-Level and explicitly named reviewer for their assigned recommendation versions. Identity/medical files and employee identity processing require separate sensitive HR/C-Level grants. Generic RRF PATCH/DELETE and legacy workflow mutation endpoints reject managed seven-stage records. Administration alone does not substitute for a formal business signature. The explicitly enabled administrator delegation mode below is a recorded exception authorised by the latest requirement. Existing module view-only permissions remain enforced.

Notifications in this process are persistent **in-app notifications**. Scheduling does not claim that an email was sent. The historical eleven-stage mail/offer workflow remains available only for its historical applications. No automatic WhatsApp/ODOS integration is enabled. The requested seven-stage process has no separate offer-letter/signatory stage; its employment approval is the three-signature recommendation.

Private candidate documents reuse the validated 5 MB content/extension/MIME checks and authenticated downloads. Identity/medical bytes are excluded from ordinary profile responses. Reports omit NRIC and document bytes. Checklist changes create new definitions; existing candidates retain their task snapshots.

## Explicit administrator delegation

The actual authenticated roles `super_admin` and `hr_super_admin` may enable a recruitment-only mode and select an approved HRMS editor to represent, with a mandatory 10–1000 character reason. The session/user is never replaced. The server independently validates both accounts and derives company scope, sensitive-document access and business responsibilities from the represented user. It still checks the actual requester, designated C-Level and named reviewer and all mandatory stages. Ordinary users cannot activate the mode by forging client headers.

Signature `actor_id`, verification/acknowledgement actors and immutable workflow-event actors remain the actual administrator. Signature snapshots add `onBehalfOf` and `adminReason`; events add `adminEdit` (administrator ID, represented user ID, reason). Only the administrator's own stored signature image can be attached. The signature labels and completion PDF disclose the delegation. Idempotency binds both actor and delegation context, preventing replay under another administrator, target or reason.

The browser mode is memory-only and applies only on Recruitment Requests and the seven-stage API. Leaving the register, reloading or changing accounts disables it. Creating/adopting RRFs and changing setup require normal mode. Delegated document downloads remain authenticated and use the represented user's document permissions. No migration is needed: the existing immutable JSON snapshots/events hold the added attribution.

## Historical eleven-stage specification

# Recruitment workflow specification

## Integration boundary
This enhancement uses the existing LENOG session, `requireAuth`, HRMS module gate, AppLayout, Wouter, React Query, Drizzle and SMTP utility. `/hrms/recruitment` remains the RRF register; workflow pages live beneath it. Global account roles are unchanged. Payroll signature images/chops and ODOS integrations are not used by recruitment.

RRF, candidate, application and employee are separate entities. Application IDs are displayed as APP-000001, using a database primary key; candidate IDs permit repeat applications. RRF linkage uses `hrms_recruitment_requests.id`, never the non-unique RRF number. Unlinked applications need both scoped HR and workflow administrator assignments plus a reason. Every application has a company and department. Legacy RRFs remain nullable and are not reassigned.

## Persistence
`lib/db/src/schema/hrmsRecruitmentWorkflow.ts` declares candidate/application masters, role assignments, document versions, screenings, HOD reviews, interviews/interviewers, assessment completions/evaluations, recommendation versions, offer versions, approval history, acceptance records, verification requirements, templates, onboarding tasks, RRF fulfilments, employee-company relationships, communications, application audit and administration audit.

Narrative stage forms are JSONB snapshots within separate stage-specific tables. Monetary package contents are validated with strict Zod schemas, itemised allowances and decimal precision checks. Recommendation and offer version identifiers, assignment/approval routing, document links, interviewer assignments, tasks, requirements and fulfilments are relational columns/FKs. Documents are private base64 data in PostgreSQL, following the existing Training Directory pattern; ordinary APIs select metadata explicitly and never return bytes. This is database-backed storage, not public assets or a training-record attachment.

The additive migration creates the new tables, indexes, FKs and immutable-history triggers. It also adds a trigger to the existing RRF table to block company/department changes while applications reference it and headcount reductions below recorded accepted hires. It does not backfill, delete, rename or truncate existing rows. Apply once, transactionally; it is not a reset script. Company association is a new employee-company relationship, preserving the existing employee schema and historical records.

## Action protocol
POST `/api/hrms/recruitment/applications/:id/actions/:action` with `{version, requestKey, input}`. `requestKey` is a client UUID; input has a strict per-action schema. Application locking, permission checks, business writes, task notifications and audit insertion occur in one database transaction. Stale versions are rejected. Repeating the same action/key/input/actor returns the existing application. Repeated conversion also returns the linked employee. There is no application PATCH endpoint and no client-provided approval timestamp or approver ID.

Stage number, workflow status, approval status and terminal outcome are distinct. Only KIV can be reactivated; completed and rejected applications cannot progress. Candidate rejection never changes the RRF status.

| Stage | Actions and gates |
| --- | --- |
| 1 | `submit-application`: latest CV and application form must be uploaded and verified; creates HR screening task. Drafts may remain incomplete. |
| 2 | `complete-screening`: authenticated officer, date, qualification/experience assessments, comments and decision. Shortlist requires assigned scoped HOD; rejection closes with retained comments. |
| 3 | `submit-hod-review`: assigned HOD, explicit reviewed acknowledgement and remarks. Proceed requires date/time with timezone, duration (60 default), mode and explicitly assigned interviewers. Rejection closes. |
| 4 | `request-reschedule`, `acknowledge-interview`, `send-invitation`, `confirm-invitation`: HR confirms venue/details; invitation requires SMTP submission or documented manual completion. Rescheduling creates a fresh proposal and keeps earlier schedules. |
| 5 | `record-assessments`: latest PAEI and DISC uploads must be verified. No scoring/classification formula is invented. `record-reminder` tracks manual WhatsApp evidence on the interview date in its recorded timezone. |
| 6 | `submit-evaluation`: each assigned interviewer records attendance, assessments, comments and recommendation once per interview. `decide-interview`: assigned HOD waits for all evaluations; hired advances to recommendation, unsuccessful closes, KIV stays searchable. `reactivate` requires HR reason and retains evaluations. |
| 7 | `submit-recommendation`: assigned HOD supplies complete package and scoped CEO. `check-recommendation`: HR completeness checkpoint. `approve-recommendation`: only designated CEO, approved or returned with remarks. Returns produce a new version, new HR check and fresh CEO approval. Approved version cannot be overwritten. |
| 8 | `prepare-offer`: HR selects matching company/type template, verified PDF and named signatory; package is copied exclusively from the approved recommendation. `submit-offer`, `approve-offer`: independent signatory checkpoint. Returned offers require a new version. `issue-offer` rejects before signatory approval. `revise-offer` supersedes a draft/approved/issued unaccepted letter and requires fresh signatory approval; useful for expiry corrections. |
| 9 | `record-acceptance`: signed verified PDF explicitly linked to the current issued offer version required for acceptance, plus matching document-checklist template. Awaiting, declined and withdrawn outcomes supported before acceptance. Requirements snapshot required/not-required decisions. `verify-requirement`: latest application-owned document and explicit sensitive HR grant required; records verifier/date/remarks. Uploading a replacement clears earlier requirement verification. |
| 10 | `initiate-onboarding` requires acceptance and all mandatory verification. Matching template provides task definitions; required tasks cannot be omitted or weakened. PPE/plant tasks depend on approved package. Assignees need explicit company/own-task-department responsibilities. `update-task` supports not_started, in_progress, blocked, completed and HR-authorised not_applicable with remarks. Evidence-required completion is enforced. `confirm-joining` requires a non-future date. `complete-onboarding` checks every required task plus joining confirmation. |
| 11 | `convert-employee` requires HR confirmation, explicit FTE/ICS/Intern mapping with reason, confirmed employee code and identity. Normalised identity/code advisory locks plus unique employee constraints prevent concurrent duplicates. The QA hardening migration adds a normalised-identity unique index across all writers, including Employee Directory; existing conflicting identities must be reconciled before that index can be installed. Create uses existing employee validation and initial employment history; ICS/Intern require contract end date. Link checks active identity/code/classification/department and exactly one current history period; changes to an existing engagement must first use Employee Directory. Success links company, application, employee and RRF fulfilment atomically, records completion and retains all documents/history. |

`comment` provides an HR remark throughout an active application. Every business action records the authenticated user, including actual designated approvers. Super admin access does not replace CEO or signatory approval.

## Company and responsibility security
Responsibilities are HR, HOD, interviewer, CEO, signatory, onboarding and administrator. Assignments are company-scoped and optionally department-scoped; active duplicate assignments are prevented. A super admin bootstraps administration. A scoped administrator can grant within scope, but only a super admin can grant administrator responsibility. Approved HRMS edit access is required for designated actors. Existing HRMS view-only restrictions apply to every mutation.

HR accesses its assigned company/department scope. HOD must also be named on the application; interviewers must belong to the current interview; CEO/signatory must be named on the relevant version. Department users see their assigned tasks, linked evidence, minimal candidate identity and their own task history, not interview assessments/contact details/packages. Salary packages/offers require explicit HR, named HOD, designated CEO or designated signatory access. Identity/medical documents need an additional sensitive grant for HR or the designated CEO. Administration alone does not confer these document permissions.

After migration, RRF register reads/summaries are scoped to HR/administrator/HOD assignments, and writes to HR/administrator assignments; super admins retain register administration and access to unattributed legacy RRFs. Before migration the original register access is retained, so the existing application remains usable during rollout. The recruitment/hiring portion of the general HRMS Dashboard uses the same company/department RRF scope. Workforce, training, satisfaction and Employee Directory access retain their existing HRMS permissions; this does not retrofit company segregation across unrelated modules.

## Multi-hire RRF semantics
Accepted offers reserve RRF headcount transactionally using the RRF row lock. When all heads have accepted, an open RRF becomes completed, retaining an existing close date and using the acceptance date otherwise. An accepted candidate is still not an employee. Each joined/converted application creates its own fulfilment record. Joined count and accepted count remain separate in reports. Legacy single employee/name fields are preserved and conservatively count as an existing fulfilment unless the linked legacy employee already appears in the new child records. Unreconciled legacy name-only hires require administrator review; they are never silently discarded or matched by name.

The register now displays child employee links alongside legacy filled-by information. A legacy RRF with no company must be deliberately reconciled by an administrator before it can be used by a new application.

## Communication and document APIs
- GET `/workflow/config`: authorised companies, assignments, templates, stage/action vocabulary and SMTP readiness.
- POST `/workflow/assignments`, `/workflow/assignments/:id/revoke`, `/workflow/templates`: scoped configuration, attributed administration audit.
- GET/POST `/applications`; GET `/applications/:id`: search/filter and permission-redacted detail with available action schemas.
- POST `/applications/:id/documents?kind=...`: raw upload, file name header, 5 MB maximum; task assignees additionally supply `taskId` for evidence.
- POST `/applications/:id/documents/:documentId/verify`: verified document metadata; pre-employment uses its own verification action.
- GET `/documents/:id/download`: authenticated authorisation, attachment disposition, no-store and nosniff.
- POST `/communications/:id/send`: persists sending state, awaits existing sendMail, then records submitted_to_smtp or failed. Approved offer PDF is attached. SMTP acceptance is not delivery confirmation.
- POST `/communications/:id/reconcile`: HR records evidence for uncertain/pending/failed external submission; manual offer issuance advances only the current approved version.
- POST `/communications/:id/acknowledge`: recipient acknowledgement of in-app tasks.
- POST `/workflow/overdue-notifications`: attributed, idempotent daily in-app reminders for overdue tasks within HR scope.
- GET `/workflow/overview`: authorised stage counts, outcomes, task ownership/progress, RRF headcount and calendar-day turnaround with sample counts.

No automatic email to real recipients occurs in tests. WhatsApp uses a prefilled click-to-chat link; opening it is not recorded as sending. External transmission is deliberately initiated by HR. In-app notifications remain available without SMTP. Automated overdue scheduling is not installed; HR runs the check in Tasks/Onboarding.

## Operational constraints
Approved PDF content is human-reviewed against the immutable package; uploaded PDF text is not semantically compared by an automated legal-document parser. The PDF generator populates the structured approved package, company and template text; HR/signatory review remains required. There is no automatic digital signature or company chop. Date inputs use calendar dates. The browser captures its local timezone with interview scheduling and displays entered local times without shifting them on re-render. API callers may provide `timeZone`; otherwise the ISO offset is retained (or UTC for Z timestamps). Interview-day reminder gating and reminder text use the recorded interview timezone.

Accepted-offer withdrawal after acceptance/onboarding is not a supported reversal: an administrator must reconcile the business case and headcount under an approved future cancellation workflow rather than rewrite immutable acceptance history. Existing-employee rehiring/engagement changes remain in Employee Directory. No production deployment or live migration is implied by development builds/tests.

## Independent QA hardening migration

After the base workflow migration, apply `lib/db/migrations/20261104_recruitment_qa_hardening.sql` through approved release controls. It adds a nullable signed-document offer-version FK and immutable association protection, preserving existing documents without guessing their offer version. Unaccepted legacy offers need a fresh verified signed-letter upload when their existing file has no version association. It also installs `employees_nric_normalized_unique`, covering case/space/hyphen variations across all employee writers. The read-only preflight in the migration reports conflicting identity-group counts without exposing identity values. Installation refuses existing conflicts without changing any records; do not delete, truncate or replace records to force it. Index creation can block writes and needs a maintenance window. Neither migration was applied to configured development/live data during QA.

## NRIC publishing workaround — 12 November 2026

**Development workaround completed; NOT READY TO PUBLISH.** This update supersedes the historical development-installation statement above. No production DDL or publication occurred.

The existing expression index was valid PostgreSQL and both inspected databases had zero conflicting normalized identities. The reported Publish failure concerns generated/serialized SQL for that expression index, not invalid employee NRIC data. The exact Replit failing statement and control-plane Publish diff are unavailable in this environment, so the platform-specific serializer failure is not independently confirmed.

The running development API target was verified against its actual process environment and database cluster identity, independently of a distinct read-only live candidate. Development is PostgreSQL 16.10; the live candidate reports PostgreSQL 16.15. Both use C.UTF-8 database locale. The actual production deployment binding remains unverified; a live candidate is not proof of that binding.

`lib/db/src/schema/employees.ts` now declares database-owned `nric_normalized text GENERATED ALWAYS AS (NULLIF(upper(regexp_replace(nric,'[[:space:]-]','','g')),'')) STORED` and ordinary unique index `employees_nric_normalized_unique(nric_normalized)`. The independent raw `nric` unique constraint is preserved. Normalized blanks become NULL, so distinct blank forms remain exempt from normalized uniqueness while exact duplicates still obey raw uniqueness. No application-side identity copying, employee rewrite, authentication or business-rule change was added. Employee API projection remains unchanged and generated values cannot be manually forged.

The forward migration is `lib/db/migrations/20261112_employee_nric_generated_index.sql`. It validates the stored expression, collation, computed-value equivalence and replacement index readiness/validity/uniqueness/operator class, builds a temporary replacement while the old protection remains, then swaps names within a transaction. The rollback under `lib/db/migrations/rollback/` restores a valid expression index before removing the column-based protection. Existing historical migrations are unchanged; the development recruitment installer now includes the forward migration afterward. Test schema builders were updated to create real generated columns rather than ordinary nullable stand-ins. Stored generated columns can rewrite the physical employee table and require a separately reviewed production maintenance window.

`scripts/migrate-employee-nric-index.mjs` defaults to read-only checks and has only guarded development backup/apply modes. It refuses production mode, nonlocal endpoints, identical/mismatched cluster identities, unverified running development API bindings, conflicts, missing uniqueness protection, unverified/changed backups and changed protected data since backup. Future applies require the exact backup and migration SQL to have passed isolated restore/migration/rollback tests. It does not support production migrations or deployment hooks.

A full custom-format development backup was created with private permissions and successfully restored into a new harness-owned PostgreSQL cluster before development DDL. Private receipt/evidence: `.local/nric-index-workaround/backup-receipt.json`, `restore-test-receipt.json`, `development-application.json` and `final-integrity.json`. Development has 82 employee records. Hash comparisons against the restored pre-change backup show all original fields across 65 protected application tables unchanged, including original NRICs, employees, payroll, contracts and organisation assignments. There are zero generated-value mismatches. Only the additional derived column and equivalent index changed. Sessions/login logs/outbox are excluded from business-data hashes because normal application operation may update them.

### Recomputed diff and release-plan findings

The supported local Drizzle source-push inspection has no NRIC change pending against development. Read-only native schema capture and database introspection were also used to recompute a candidate-to-development database diff locally. It contains 170 statements, 36 added tables and no DROP/TRUNCATE statements. Its NRIC statements are valid and were executed successfully on an isolated native-schema clone:

```sql
ALTER TABLE "employees" ADD COLUMN "nric_normalized" text
GENERATED ALWAYS AS (NULLIF(upper(regexp_replace(nric,
  '[[:space:]-]'::text, ''::text, 'g'::text)), ''::text)) STORED;
CREATE UNIQUE INDEX "employees_nric_normalized_unique"
ON "employees" USING btree ("nric_normalized" text_ops);
```

This is **not** the actual Replit Publish diff. No expression-based NRIC index remains in the inspected development catalog or these local NRIC statements. Full local plan execution on an owned empty-schema clone **failed** at statement 141: generated `recruitment_document_version_idx` SQL assigns `text_ops` to integer `application_id` and `int4_ops` to text `kind` (`42804`). Native PostgreSQL schema capture loads correctly; the invalid statement is in the introspected/generated plan. Other generated multi-column indexes also need review. No unrelated index or recruitment business logic was changed to work around this. The full plan must not be applied as generated. Private SQL and failure evidence are retained in `database-to-database-plan.json` and `full-plan-validation.json`.

### Executed tests

- `node scripts/nric-index.integration.mjs --backup <private-backup> --diff-plan <local-plan> --candidate-schema <native-schema-only-snapshot> --nric-only`: **85 checks passed**, including 32 INSERT/UPDATE equivalence scenarios (NULL, exact/distinct blanks, spaces/hyphens/case, significant punctuation and Unicode), stored-column write rejection, duplicate failure rollback, repeatable forward migration, inverse rollback, restored real development record preservation and actual recomputed NRIC SQL execution. All mutations use new harness-owned local clusters; configured databases are not used by the test process.
- The same command without `--nric-only`: **failed full-plan validation**, as described above. This failure remains a release blocker, not a passed test.
- `node --test scripts/recruitment-migration.test.mjs`: passed preflight, backup, guards, idempotency and conflict handling.
- `node scripts/org-chart.integration.mjs --browser --regression`: 23 groups passed, zero failures; 12,496 HTTP/geometry assertions and 115 Chromium assertions, including employee management, normalized identity protection, Directory/assignment synchronization, access controls, payroll/contract-route regressions and PDF/PNG exports.
- `RRF_SEVEN_STAGE=1 RECRUITMENT_INDEPENDENT=1 RECRUITMENT_REGRESSION=1 node scripts/recruitment-workflow.integration.mjs`: passed 1,937 HTTP checks and 109 domain tests plus independent QA scenarios. No outbound messages. Its isolated schema namespace is explicitly mapped for the public-scoped migration; the dedicated NRIC suite executes that migration verbatim in public.
- `pnpm run build`: passed workspace type checks and builds (existing nonblocking warnings).
- Read-only running development browser: 55 checks passed; actual Directory matching remains 10 proposed / 43 unmatched active, with zero real employee/assignment writes and no API errors/runtime exceptions.
- Read-only final integrity: all 65 protected original table projections match the restored backup; zero NRIC normalization mismatches; source and generated columns have identical collations.

Before publishing: obtain and review the actual Replit Publish diff, verify its actual production database binding, create and restore-test a backup of that exact target, and resolve any confirmed generated-index issues without weakening constraints. Review all remaining module/table additions and existing HR/LOS release gates independently. Production migration and publishing still require separate authorization.
