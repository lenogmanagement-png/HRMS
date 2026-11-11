# Organisation Chart recovery and deployment assessment

Verified on 11 November 2026 against commit `e387875e3d55258b17af9f282878b53b31f5ac18`. Decision: **NOT READY TO PUBLISH**. Development verification passes; HR acceptance and production release prerequisites remain blocked. No database migration, employee assignment, production configuration change or publication was performed during this resumed session.

## A. Current progress

The working tree was clean at recovery. The latest commit already contains the Organisation Chart implementation **and** the subsequent troubleshooting work, despite its general commit title. The previous [implementation report](ORGANISATION_CHART_IMPLEMENTATION_REPORT.md) is superseded on payroll failures and development installation by the [release readiness report](ORGANISATION_CHART_RELEASE_READINESS.md). This assessment checks those reports against actual source, fresh executions and read-only database evidence.

Completed and freshly verified:

- Sidebar navigation and chart route; authenticated chart API and browser rendering.
- Management/department/position hierarchy, reporting links, vacancies, capacity validation and cycle rejection.
- Current employee names, titles and safe photographs retrieved from existing employee records. No PDF employee import or replacement.
- Employee updates, department transfers, approved position/reporting changes, registration and resignation; successful source mutations invalidate chart queries. A transferred/resigned employee becomes ineligible for the old placement; HR explicitly approves the new placement. The chart does not infer reporting authority from job-title text or account reporting-manager fields.
- Search, department filtering, expand/collapse, pan/zoom, restricted employee profiles, mobile layout and actual PDF/PNG downloads.
- Reference geometry for all 78 positions. The uploaded file is actually `reference documents/Lenog Organization Chart 2026.pdf`; it was inspected as text and as a rendered page.
- HR draft/review/approval, transactional audit, stale/concurrent approval protection, role/module/account/view-only enforcement and confidential-field projection.
- Disposable migration, backup restoration, rollback/reinstallation and legacy payroll regression checks.

Partially completed: the **software workflow** for reference mapping and assignments is implemented, but real HR configuration is not approved. Development contains zero approved chart positions and zero assignments. The official chart is therefore empty; successful synthetic/reference rendering is not evidence of a populated real company chart.

Outstanding: HR decisions and verified employee placements, published database/source identity, release scope, separately approved production migration, authorised live LOS acceptance, and post-deployment smoke checks. Automatic continuous updates to an already focused browser are not implemented; current data is fetched on source saves in that client, reopening/focus/reconnect, manual refresh and export.

## B. Previously reported blockers

| Original issue | Current status, root cause and action | Remaining action |
| --- | --- | --- |
| Database isolation unverified | Resolved for development versus the supplied live candidate. Fresh read-only cluster fingerprints differ; the running development API uses the inspected development target. | Operator must verify the actual published deployment binding; a workspace variable named `LIVE_DATABASE_URL` does not prove it. |
| Development chart installation blocked | Already resolved before interruption. Four chart tables exist; 19 constraints are validated, indexes are valid and application-role privileges pass. Installation receipt and private backup are retained. No reinstallation performed. | None for development storage. |
| HR department mapping | Seven exact existing department matches remain; R&D is unmapped. Names alone cannot authorise creation or reassignment. | HR selects/approves the R&D mapping and verifies all department choices. |
| Employee placements | Still pending: 33 reference placeholders, 22 unique development name candidates, 23 named positions without a development match. No candidate is treated as verified identity. | HR verifies authoritative records and approves explicit assignments; do not copy PDF names into the employee master. |
| Reference ambiguities | Still pending: HR Non-Executive links, driver-to-driver link and the Operation Engineer → Administrative Supervisor → Documenter branch. | HR confirms or corrects these relationships before approving the initial draft. |
| Two legacy payroll failures | Already fixed before interruption. Fixtures lacked current required named approver/reviewer fields. Actual repaired scripts pass again inside the full chart run; calculation/signing/finalisation rules remain unchanged. | None from these failures. |
| LOS/OIDC exchange | Twelve anonymous live configuration/security checks pass again. They cannot prove code exchange, identity mapping or a returned authenticated user session. | Designated authorised user completes LOS → HRMS login and role acceptance. Global logout remains untested; discovery has no end-session endpoint. |
| Production migration/source compatibility | Live candidate lacks all four chart tables **and 32 other source-model tables** for earlier recruitment/contract work. This is a broader release dependency, not an organisation-only migration defect. | Verify deployed source revision and choose an organisation-only patch or separately approve the coordinated release and its prerequisites. |
| Final regressions | All required locally executable suites listed below pass. An additional launcher test initially failed due to asynchronous stdout arrival after successful health readiness. Fixed that test's readiness wait; both launcher cases pass. | Production acceptance remains separate. |

Minor observations: existing frontend source-map/mixed-import/bundle-size warnings and a database driver SSL-mode deprecation warning are non-fatal. No dependency or authentication settings were changed to suppress them.

## C. Files modified

Changed during this resumed session:

- `scripts/development-workflows.test.mjs`: await owner readiness output instead of assuming the pipe has delivered it when the health request succeeds. Original concurrent ownership, waiter shutdown, takeover and port-collision assertions remain.
- `docs/ORGANISATION_CHART_RESUMPTION_REPORT.md`: this assessment.
- `docs/ORGANISATION_CHART_RELEASE_READINESS.md`: link to the fresh assessment.

Existing implementation preserved: `artifacts/api-server/src/routes/orgChart.ts`, `src/lib/orgChart.ts`, `src/lib/orgChartReference.ts`, `src/lib/orgChart.test.ts`; frontend chart page, administration/canvas components, API/layout/export helpers and existing router/sidebar/HRMS invalidation integration; `lib/db/src/org-chart.ts`, `src/schema/orgChart.ts` and the additive migration. Existing payroll fixture/isolation fixes are retained. No application source, employee data, payroll rules or LOS implementation was changed during resumption.

Private regenerated evidence is under `.local/org-chart-qa/`, `.local/org-chart-release/` and `.local/org-chart-resume/`, all excluded from Git. Resume logs and the reference rendering are inside a mode-0700 directory; mapping and database evidence must remain private.

## D. Test results

These are fresh executions, not copied historical passes. Unit/recruitment children had configured database/live/SSO/mail/sync variables removed; the unit runner received an unusable loopback database URL. Integration writes were confined to self-created disposable clusters. No real employee or payroll record was modified.

| Category | Actual command | Result |
| --- | --- | --- |
| PASSED | `pnpm run build` | Workspace TypeScript checks and both production builds; exit 0. |
| PASSED | `pnpm --filter @workspace/api-server test` (isolated environment) | 44 passed, zero failed; exit 0. Includes mocked cryptographic LOS verification. |
| PASSED | `node scripts/org-chart.integration.mjs --browser --regression` | 19 groups passed, zero failed; 6,257 HTTP/semantic assertions and 53 Chromium assertions; exit 0. |
| PASSED | Same full chart command | Functional rendering, full reference geometry, hierarchy/capacity/vacancies, employee retrieval, search/filter, expand/collapse, zoom/pan, mobile layout, real PDF/PNG downloads and complete-card multipage PDF coverage. |
| PASSED | Same full chart command | Name/title/photo update, transfer/reassignment, reporting change, registration/resignation and client invalidation; real synthetic cookie sessions, authorisation/confidentiality, cross-origin denial, stale proposals, competing approvals and audit failure rollback. |
| PASSED | Same full chart command | Both actual `freelance-payroll.integration.mjs` and `payroll-workflow.integration.mjs` child scripts; calculations/import/CRUD, role checks, concurrency, signatures, rejection and finalisation. Also fresh current payroll lifecycle and preservation of historical synthetic rows. |
| PASSED | `RRF_SEVEN_STAGE=1 RECRUITMENT_INDEPENDENT=1 RECRUITMENT_REGRESSION=1 node scripts/recruitment-workflow.integration.mjs` (isolated environment) | 1,937 HTTP checks, 109 HRMS domain tests, 21 independent scenarios; includes seven-stage, admin, C-Level and signature coverage; exit 0. No outbound messages. |
| PASSED | `node scripts/freelance-payroll-pdf.test.mjs` | Totals/grouping/adjustments, signatures, snapshots, headers and 90-row pagination; exit 0. |
| PASSED | `node --test scripts/development-workflows.test.mjs` after fix | Both API/frontend concurrency and handover cases pass; exit 0. |
| PASSED | `node scripts/org-chart-release-check.mjs --check` | Read-only metadata and development reconciliation; distinct clusters and running development target verified; exit 0. This command succeeding does **not** declare production readiness. |
| PASSED | `node .local/org-chart-resume/storage-check.mjs` | Read-only development identity, schema/privileges and 61 legacy fingerprints match the installation receipt; backup readable and mode 0600; exit 0. |
| PASSED | Full chart run backup/rollback groups | Pre-migration synthetic backup restored to a second disposable database; removal of only new tables and reinstall preserve legacy data. Real development backup was only listed, not restored. |
| PASSED | `node scripts/org-chart-auth-check.mjs` — public checks only | 12 anonymous live checks pass. Overall command exits **2** because genuine login is BLOCKED. |
| PASSED | `node scripts/org-chart-release-check.mjs --apply-production` via assertion wrapper | Unsupported argument rejected with exit 1 before database access; wrapper confirms expected rejection and exits 0. No migration attempted. |
| PASSED | `git diff --check` | No whitespace errors. |
| FAILED, RESOLVED | Initial `node --test scripts/development-workflows.test.mjs` | One API log-timing assertion failed; frontend passed. Test wait corrected and both cases rerun successfully. No unresolved executed test failure. |
| BLOCKED | Genuine live LOS code exchange/session/role acceptance | No designated authorised live test-account/session is available. |
| BLOCKED | Published runtime database/source verification | No connected Replit deployment control-plane access. Supplied live candidate is not proven to be the published binding. |
| NOT RUN | Production migration, production backup/restore, production employee assignments, publication and post-publication smoke | Require verified target, approved release scope and separate production authorisation. |
| NOT RUN | Global LOS logout and complete manual editing journeys for every unrelated module | No authorised live session; existing-module automated coverage does not establish exhaustive manual acceptance. |

Existing-module scope: employee CRUD/exit and directory UI, recruitment/Offer Letter routes, contract preservation and administration GET/navigation, payroll, dashboard and user/role workflows have the automated coverage above. Contract administration coverage is not a complete browser editing journey.

## E. Database status

Development uses local `heliumdb`; the supplied live candidate uses a separate Neon cluster. Their fingerprints are `0de9ec6126f78358` and `b970f0f618e2976c` respectively. The actual published database binding is **unverified**. All configured-target checks in this resumed session ran in read-only transactions; live employee rows were not queried for mapping.

Development storage is already installed and has zero approved positions/assignments. All 61 protected legacy table fingerprints still match the earlier migration receipt, including employees, accounts, employment history, contracts and payroll. Session/login/outbox operational tables are excluded from that historical comparison. The protected development archive can be listed; restoration evidence is synthetic only.

Production requires the additive chart migration if the verified deployment target also lacks these tables:

`lib/db/migrations/20261111_company_organisation_chart.sql`

SHA-256: `bcadd209e3bb613a4434e7852531a4f3823220bd6234a500197a12890029fb12`.

It creates four tables and three explicit indexes with foreign keys to existing employee/user/department data. No employee seeding or legacy-row updates are included. No migration was run here. The earlier release report contains the proposed transaction, backup, privileges, validation and rollback procedure; its broader migration prerequisites need separate release approval.

## F. Deployment readiness

**NOT READY TO PUBLISH.** No remaining Organisation Chart application defect was found in executed checks, and prior development remediation was complete before interruption. The empty real chart and unverified production release prerequisites prevent an immediate publishing recommendation.

Minimum actions to clear the gate:

1. An operator verifies the published deployment's selected database variable/cluster and exact source revision without sharing credentials; selects the release scope and accounts for missing existing-module tables.
2. HR approves R&D mapping and ambiguous branches, verifies actual employee IDs and approves the initial structure/assignments through the authenticated workflow. Name candidates are review aids only.
3. A designated user completes genuine live LOS sign-in and confirms the resulting HRMS identity and permissions. No authentication secrets or LOS settings need to be changed based on current evidence.
4. Obtain explicit approval for the exact production migration/target, take and validate the approved production backup, apply and validate the approved migration, then obtain separate publishing approval and perform post-release smoke checks.

These steps require HR decisions, deployment metadata or production authorisation; they cannot safely be inferred or completed by copying development/PDF data. Existing working code and data have been preserved.
