# LENOG HRMS Organisation Chart release readiness

The latest [final production readiness assessment](ORGANISATION_CHART_FINAL_PRODUCTION_READINESS.md) contains fresh targeted verification, HR reconciliation, exact Replit interface checks, live LOS acceptance steps and the production migration/recovery procedure. Production binding and HR/live-login approvals remain unresolved.

Fresh verification after session recovery is recorded in [the resumption report](ORGANISATION_CHART_RESUMPTION_REPORT.md). It confirms the completed remediation below and records the remaining production gates and a corrected development-launcher test timing race.

Development remediation is complete and all executed automated test suites pass. The recommendation is **NOT READY TO PUBLISH** because the published database binding, production schema/release scope, HR structure approval and genuine LOS user sign-in remain unresolved. No production migration, publication, employee reassignment, account change or authentication configuration change was performed.

This report records the remediation completed on 11 November 2026. The earlier [implementation report](ORGANISATION_CHART_IMPLEMENTATION_REPORT.md) describes the module and initial verification; its payroll failures and development installation blocker have been superseded by the results below.

## A Issues resolved

| Original issue | Root cause | Correction and verified result |
| --- | --- | --- |
| Development database identity was unverified | Application configuration and database identity had not been inspected together | Matched the running development API's environment to `DATABASE_URL`, then compared PostgreSQL cluster identifiers against `LIVE_DATABASE_URL` in read-only transactions. These are distinct clusters. |
| Organisation storage missing in development | The additive migration had only been rehearsed in disposable clusters | Applied only `20261111_company_organisation_chart.sql` to verified local `heliumdb`, after a private full backup. All four tables and three explicit indexes are installed. No existing table was altered or seeded. |
| Existing data preservation needed proof on the configured development target | Synthetic tests did not establish preservation of the actual development copy | Before/after fingerprints match for 61 legacy data tables, including all 82 employee rows, users, employment history, contracts and payroll. A separate post-test read-only comparison found no changes to those 61 tables. Session/login/outbox operational tables were excluded from these fingerprints. |
| First legacy payroll script failed at stale-version assertion | Batch fixtures omitted required approver/reviewer fields; the two-column synthetic user table could not represent current roles | Built the synthetic user table from the current model, created eligible synthetic users, provided the named approver and explicit `reviewerId: null`, and retained the original 409 version/membership assertions. Added invalid/missing assignee checks. Script passes. |
| Second legacy payroll script failed creating a batch | Fixtures predated named approver/reviewer requirements | Supplied the existing synthetic Management approver and reviewer for ordinary, rejection and optional browser batches. Original sequential signing, actor, role, rejection, finalisation and concurrency assertions remain intact. Script passes. |
| Payroll scripts relied on a fixed local test port | A loopback hostname alone did not prove ownership of the target database | Both scripts now create their own disposable clusters, compare `SHOW data_directory` to the newly created directory, disable external mail/sync in the test process, and clean up their own clusters. The organisation suite executes the actual files without rewriting their source. |
| Repeatable release checks were absent | Database/configuration evidence was not captured in a reusable form | Added a read-only database/reconciliation preflight and anonymous live authentication preflight. The database tool has no production apply mode, requires the running local development target and a distinct live cluster before development installation, and preserves an installation receipt. |

Payroll application code, formulas, signing rules and approval controls were not changed. No product source under `artifacts/` or `lib/` changed during this remediation. Existing unrelated uncommitted work remains intact.

The development installation was checked again and returned `ALREADY INSTALLED` with `writes: false`. All 19 new constraints are validated; no new index is invalid. The application database role has SELECT, INSERT and UPDATE on each new table and USAGE on the audit sequence. The existing development API health endpoint returns 200, while an anonymous chart request correctly returns 401.

## B Remaining issues

### Published database binding and source scope

`LIVE_DATABASE_URL` identifies a reachable Neon database and is distinct from the running development database. It is not, by itself, proof that the published Replit deployment selects that same database. The deployment control plane is not connected in this session. Published health and SSO responses deliberately do not expose database identity. Confirmation is still needed for the published deployment's selected database variable, host/database and source revision; passwords and full credential-bearing URLs are not needed.

Read-only comparison uncovered a broader release dependency: development has 32 pre-existing contract/recruitment tables that are absent from the supplied live target, in addition to the four new organisation tables. Publishing the entire current workspace without accounting for these dependencies would be unsafe. Choose either an organisation-only change applied to the verified published source revision, or a separately approved coordinated release of the other pending workspace changes. Their migrations must not be silently included in the organisation rollout.

The optional `hrms_training_record_prices` table is absent in both inspected environments. Existing training code explicitly checks its storage readiness; this is not an organisation dependency. It remains an existing optional feature configuration issue and was not installed or changed under this task.

### HR department mapping and employee verification

The reference contains 78 positions. The configured development database currently contains **zero approved organisation positions and zero assignments**. No real assignment was inferred or written. The official chart therefore remains empty pending an authenticated HR user's approved initial structure; the reference template and reconciliation handle this state without crashing.

Reference department matches are:

| Reference department | Development ID | Supplied live reference ID | Review status |
| --- | --- | --- | --- |
| Sales & Marketing | 2 | 2 | Exact existing name match |
| Tendering | 1 | 1 | Exact existing name match |
| Finance | 3 | 3 | Exact existing name match |
| Human Resources | 5 | 5 | Exact existing name match |
| Operation | 4 | 4 | Exact existing name match |
| Engineering | 7 | 7 | Exact existing name match |
| Project | 6 | 6 | Exact existing name match |
| R&D | None | None | HR must approve a distinct department or another explicit mapping |

The seven matching IDs were read independently from both environments; their equality was verified rather than assumed. Reference employee reconciliation uses development records only:

- 33 positions have `Name`/`TBF` placeholders. These are vacancy hints requiring HR confirmation, not confirmed live vacancies.
- Of 45 named positions, 22 have one normalized-name candidate and 23 have no matching development employee.
- All 22 candidates are active under the current HRMS exit rule and match the mapped department where the reference specifies one.
- Fourteen candidates have different current job-title labels from the PDF position label. These are review items, not permission to replace the current title.
- Zero employee assignments have been verified or written by the remediation. Candidate names alone do not establish identity or reporting authority.

The private review file `.local/org-chart-release/mapping-review.json` lists every reference position, its parent, department mapping, placeholder status and candidate details for HR. It contains permitted employee organisation details and is mode 0600 inside a mode 0700 directory, excluded from Git. Production employee records were not queried for this reconciliation. HR must verify current production records through the existing authorised workflow before approving production assignments.

The unusual reference connections still need HR confirmation: Angela Jerome's two Non-Executive reports, the driver-to-driver branch, and the Operation Engineer → Administrative Supervisor → Documenter branch. The employee master has no existing employee reporting-manager relationship to backfill. Account-level `users.reportingManagerId` is a different identity model and was not copied into the chart.

### Genuine live LOS authentication

Twelve anonymous live checks pass: discovery, exact issuer, HTTPS callback, Code/S256 support, public signing keys, published health/SSO configuration, client/callback redirect parameters, state/nonce, secure HTTP-only flow cookie, anonymous access gating, disabled production dev login and rejected unsolicited callback.

A genuine LOS user login, authorization-code exchange, identity mapping and returned authenticated HRMS session remain **BLOCKED**. No designated authorised test account or authenticated browser session is available in this task. An anonymous redirect is not evidence of a successful user login. Existing session, identity-mapping, role and logout code was inspected and remains unchanged. Global logout propagation was not tested; discovery currently provides no `end_session_endpoint`.

The authentication checker exits with code 2 while a required check is BLOCKED, and code 1 for a failed check. Public configuration successes therefore cannot be mistaken for a passing end-to-end release gate.

## C Test results

| Test | Result | Details |
| --- | --- | --- |
| Frontend/backend builds | PASS | `pnpm run build` completed, including all workspace TypeScript checks and both production builds. Existing Vite source-map, mixed-import and bundle-size warnings remain non-fatal. |
| Dependency compatibility | PASS | Resolved dependency inventory and the complete workspace build succeed; package manifests and lockfile were not changed. |
| Backend unit tests | PASS | 44 tests, run with unusable loopback database settings and live database/SSO/mail/sync variables removed from the test child. Includes existing cryptographic LOS verifier/client/route tests. |
| Organisation Chart integration | PASS | `node scripts/org-chart.integration.mjs --browser --regression`: 19 groups passed, zero failed, 6,257 HTTP/semantic assertions. Uses an owned disposable cluster. |
| Employee synchronization | PASS | Actual employee name/title/photo PATCH, department transfer, approved reassignment, reporting-parent change, new employee registration, resignation, vacancy/capacity handling, cycle rejection and successful-client-mutation invalidation. No production/configured-development employee writes. |
| Payroll regression tests | PASS | Both repaired scripts run directly and pass. They also pass as child suites in the complete organisation run. Original calculations, CRUD/import, stale/concurrent protection, role checks, signatures, rejection and finalisation assertions remain. |
| Current payroll lifecycle | PASS | Fresh synthetic batch creation, prepared/approved signatures and finalisation, with historical payroll row preservation. |
| Existing payroll PDF | PASS | `node scripts/freelance-payroll-pdf.test.mjs`: grouping, totals, adjustments, snapshots, 90-row pagination, signatures and headers. |
| HRMS regression | PASS | `RRF_SEVEN_STAGE=1 RECRUITMENT_INDEPENDENT=1 RECRUITMENT_REGRESSION=1 node scripts/recruitment-workflow.integration.mjs`: 1,937 HTTP checks, including 291 seven-stage checks, 53 administrator checks, 61 C-Level appointment checks and 27 signature checks; 21 adversarial scenarios; 109 HRMS domain tests. No external messages. |
| Export and responsive UI | PASS | 53 Chromium assertions, actual PNG/PDF downloads, full reference render, complete-card PDF coverage, mobile layout, search/filter/pan/zoom/expand/collapse, HR approval UI, restricted profile and existing-module navigation. The large synthetic/reference export has 17 PDF pages. |
| Security verification | PASS | Real synthetic cookie sessions, account approval, module grants, view-only restrictions, backend admin denial, cross-origin denial, safe field projection, manager/cycle/capacity checks, stale proposals and transactional audit rollback. |
| Development database isolation | VERIFIED | Running development API target matches the inspected local connection; PostgreSQL cluster fingerprint differs from `LIVE_DATABASE_URL`. Actual published deployment binding remains unverified. |
| Development migration | PASS | Four tables and three explicit indexes installed; 61 protected legacy table fingerprints unchanged; separate post-test fingerprint comparison unchanged; 19 validated constraints; valid indexes and application-role privileges. |
| Installation idempotency | PASS | Guarded recheck returned ALREADY INSTALLED, writes false; no duplicate installation or employee seeding. |
| Backup and rollback | PASS | Private development archive exists with mode 0600 and can be listed. Backup restoration into a second disposable database and new-table-only rollback/reinstallation passed with synthetic data. The real development backup was not restored over live data. |
| Production apply guard | PASS | Unsupported `--apply-production` is rejected. The tooling cannot automatically apply a production migration. |
| LOS/OIDC public configuration | PASS | Twelve non-destructive anonymous live checks. No settings, users or credentials changed. |
| LOS/OIDC genuine user session | BLOCKED | Designated test-account/session access unavailable; no genuine end-to-end login claimed. |
| Production migration/publication | NOT RUN | Explicitly prohibited without separate approval. |

Automated testing covers synthetic API workflows and actual browser interactions. Static inspection covers authentication implementation, release configuration and unrelated source preservation. Manual HR structure/identity approval and live user sign-in were not completed. A browser route smoke check is not a claim of a complete manual editing journey for every existing module.

Machine-readable evidence is retained in `.local/org-chart-qa/results.json` and `.local/org-chart-release/`: `database-preflight.json`, `development-installation.json`, `development-storage-check.json`, `operational-checks.json`, `auth-preflight.json`, `mapping-review.json` and `production-migration-manifest.json`. These private files are excluded from Git.

## D Production database readiness and migration plan

| Target | Verified configuration without credentials | Organisation storage |
| --- | --- | --- |
| Running development API | `NODE_ENV=development`; `APP_DATABASE_URL` absent; `DATABASE_URL` → `helium:5432/heliumdb`; PostgreSQL 16.10; cluster fingerprint `0de9ec6126f78358` | Four tables installed, valid and accessible to the application role |
| Supplied live candidate | `LIVE_DATABASE_URL` → `ep-super-tooth-azrtk7tx.c-3.ap-southeast-1.aws.neon.tech:5432/neondb`; TLS requested; PostgreSQL 16.15; cluster fingerprint `b970f0f618e2976c` | Four organisation tables absent; read-only access only |
| Published HRMS deployment | `https://hrms-visual-identity.replit.app` responds; SSO callback and redirect request verified. Selected database variable, endpoint and deployed source revision cannot be inspected through currently connected tools. | Do not infer its database from workspace variable names |

The new module reads `APP_DATABASE_URL` first, then `DATABASE_URL`, through the existing shared database layer. `LIVE_DATABASE_URL` is not an application connection fallback. The guarded release tool uses it only for read-only comparison. Existing runtime and authentication settings were not modified.

The organisation-only migration is exactly:

`lib/db/migrations/20261111_company_organisation_chart.sql`

SHA-256: `bcadd209e3bb613a4434e7852531a4f3823220bd6234a500197a12890029fb12`

It creates four new tables, their constraints and three explicit indexes; existing employee, account, contract and payroll rows are not modified. The inspected live candidate has all required employee/user/department/subdepartment columns with integer IDs compatible with the new foreign keys. Read-only metadata checks also confirmed an `id` primary key on each of those four reference tables and availability of `gen_random_uuid()`. Compatibility of the entire current workspace is a separate issue because other pending modules need their own tables.

After the actual deployment target and release scope are confirmed, the proposed production sequence is:

1. Confirm the selected runtime variable, database name, cluster identity, schema/search path and exact source revision. Recheck identities immediately before any approved operation. Refuse any unexpected/partial organisation installation or missing base keys.
2. Select an organisation-only source change against that verified deployed revision, or obtain separate approval for the pre-existing contract/recruitment release. Do not publish the unreviewed working tree wholesale.
3. Obtain explicit production migration authorization for the exact reviewed SQL/hash and target. No production apply command is implemented in the development tooling.
4. Take a protected full production backup through the existing approved operator process. Retain the current deployment artifact/revision, backup timestamp, integrity fingerprints and restoration instructions outside the public application. Confirm the backup can be read. No production backup was copied during this task.
5. In the agreed maintenance window, apply only the approved organisation SQL in one transaction, with `ON_ERROR_STOP`, a short lock timeout, an appropriate statement timeout and explicit `public` search path. Use the existing application migration role, or explicitly verify its privileges on the four new tables and audit sequence. Do not run a whole-schema push, seed/reset script or development-to-production copy.
6. Verify the four table definitions, 19 constraints, primary/explicit indexes, application-role privileges and unchanged existing-table fingerprints before permitting publication. Roll back the transaction on any validation failure.
7. Publish only after separate publication approval. Verify existing authentication and representative read-only module routes. HR then approves the initial structure and real assignments through the normal authenticated workflow; there is no PDF-based account import.

If releasing the whole current workspace, the pre-existing missing table groups map to the following existing files, which require separate release review before application:

| Existing migration | Dependency |
| --- | --- |
| `20261103_external_contracts.sql` | Two external contract/placement tables |
| `20261104_recruitment_workflow.sql` | Twenty-two recruitment workflow tables, relationships and retention controls |
| `20261104_recruitment_qa_hardening.sql` | Recruitment hardening and an employee normalized-identity unique index; requires conflict preflight and lock planning |
| `20261104_rrf_seven_stage_workflow.sql` | Eight RRF workflow tables and related additive fields |

These are not organisation migrations and were not run on production. Some already contain transaction boundaries and are not safe to concatenate into an arbitrary nested transaction. Their current file hashes are recorded in the private production manifest. The optional training-price migration is outside the organisation scope and should not be silently included.

Application rollback should restore the exact pre-release artifact/revision while retaining the additive organisation tables and audit data. Do not drop those tables or restore an old database over newer HR activity as a routine application rollback. Restore a backup into a separate recovery database first if an actual data incident occurs. The destructive table-removal exercise was confined to owned synthetic clusters.

## E Files modified during remediation

| File | Change |
| --- | --- |
| `scripts/freelance-payroll.integration.mjs` | Current user/assignee fixtures, additional rejection assertions, owned cluster setup/cleanup |
| `scripts/payroll-workflow.integration.mjs` | Named reviewer/approver fixtures for every relevant batch, owned cluster setup/cleanup |
| `scripts/org-chart.integration.mjs` | Execute the actual self-isolating payroll scripts without source/connection-string substitution |
| `scripts/payroll-test-database.mjs` | New disposable-cluster ownership helper and test-only external-delivery isolation |
| `scripts/org-chart-release-check.mjs` | New read-only identity/schema/HR reconciliation preflight and guarded development-only installation with backup/integrity receipt |
| `scripts/org-chart-auth-check.mjs` | New public live authentication configuration checks that explicitly distinguish anonymous redirects from real sign-in |
| `docs/ORGANISATION_CHART_IMPLEMENTATION_REPORT.md` | Mark the earlier report historical and link current remediation results |
| `docs/ORGANISATION_CHART_RELEASE_READINESS.md` | This release report and exact gated production plan |

The original four-table SQL migration was applied unchanged in development. No application, employee/payroll/contract service, LOS integration, authentication, package manifest, lockfile or deployment configuration file was modified during remediation. Generated build output and private QA/backup artifacts are not product source changes.

## F Deployment readiness

**NOT READY TO PUBLISH.** Automated development checks are green and the development installation is complete, but release-critical business/environment approvals remain.

Before publishing, complete these specific actions:

1. Confirm the published Replit deployment's actual database selection and source revision.
2. Approve an organisation-only source release or separately coordinate the existing contract/recruitment migrations required by the full workspace.
3. Have HR decide R&D's department mapping, confirm the uncertain connectors, approve the initial structure, and verify any intended employee assignments. An explicitly accepted vacant initial structure is possible; fabricated/name-only assignments are not.
4. Complete one genuine LOS → HRMS → authenticated page → logout test using a designated authorised account, with no role/secret/callback changes.
5. Authorize the exact production migration/target after the backup and recovery plan is reviewed, then separately authorize publication after post-migration checks pass.

No claim that the enhancement is READY TO PUBLISH is justified until these release gates are satisfied. Production-changing operations and publishing remain stopped.
