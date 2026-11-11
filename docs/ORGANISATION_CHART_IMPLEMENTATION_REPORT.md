# Company Organisation Chart implementation and test report

**Historical Phase 2 and Phase 3 report.** Subsequent remediation resolved both payroll test failures and installed the organisation tables on the verified development target. Current results and remaining production gates are recorded in [Organisation Chart release readiness](ORGANISATION_CHART_RELEASE_READINESS.md). The original findings below are retained as the earlier test record.

The Company Organisation Chart is implemented at `/hrms/organisation-chart` using the existing React, Express, PostgreSQL, Drizzle, session and HRMS permission architecture. Development verification completed on 11 November 2026. The organisation module passes its executed checks; two older payroll regression scripts fail against the current payroll request contract. Production deployment is not recommended yet.

No configured application or production database was contacted by the new integration harness. All migration and record-writing tests used newly created disposable PostgreSQL clusters. The configured workspace database remains unmigrated because its isolation from production has not been established. The application displays setup pending when the four new tables are absent. No deployment, publication, employee import, account change, authentication change or production migration was performed.

## 1 Implementation summary

The module separates approved organisational positions from current employee information. Position assignments reference existing `employees.id` values. Names, current job titles, departments and safe embedded photographs are read from employee records; they are not copied into organisation tables.

The sidebar opens the chart inside the existing HRMS layout. HR administrators prepare proposals, review their contents and explicitly approve or reject them. Drafts do not appear in official charts or exports. Approval revalidates current employee eligibility and the complete hierarchy before writing structure, assignment history and audit records in one transaction. A stale proposal cannot overwrite a newer approved structure.

The reference is `reference documents/Lenog Organization Chart 2026.pdf`. All 78 positions and their visible connectors have been transcribed into an administrator-only template. HR must map its eight departments to existing HRMS departments and review the relationships before preparing a draft. The template contains occupant hints for verification but no employee IDs or assignment operations. It never creates or matches employees.

## 2 Files created or modified

Created files:

| File | Purpose |
| --- | --- |
| `lib/db/src/schema/orgChart.ts` | Four additive organisation table definitions and constraints |
| `lib/db/src/org-chart.ts` | Safe shared contracts without a database-client import |
| `lib/db/migrations/20261111_company_organisation_chart.sql` | Explicit additive SQL migration |
| `artifacts/api-server/src/lib/orgChart.ts` | Strict input validation, eligibility and hierarchy rules |
| `artifacts/api-server/src/lib/orgChartReference.ts` | Administrator-only 78-position PDF reference |
| `artifacts/api-server/src/lib/orgChart.test.ts` | Domain and reference unit tests |
| `artifacts/api-server/src/routes/orgChart.ts` | Chart, administration, approval and audit endpoints |
| `artifacts/data-app/src/lib/org-chart-api.ts` | Allowlisted API contracts and mutation invalidation |
| `artifacts/data-app/src/lib/org-chart-layout.ts` | Filtering, ancestor context, measured card geometry and escaped SVG |
| `artifacts/data-app/src/lib/org-chart-export.ts` | Complete PNG and compressed multipage PDF downloads |
| `artifacts/data-app/src/components/org-chart-canvas.tsx` | Pan, zoom, fit and branch controls |
| `artifacts/data-app/src/components/org-chart-admin.tsx` | Positions, assignments, proposals, reconciliation and reference review |
| `artifacts/data-app/src/pages/hrms-organisation-chart.tsx` | Page, filters, restricted profile and exports |
| `scripts/org-chart.integration.mjs` | Owned disposable database, real sessions, migration and API tests |
| `scripts/org-chart.browser.mjs` | Actual Chromium UI and download verification |
| `docs/ORGANISATION_CHART_IMPLEMENTATION_REPORT.md` | Implementation, validation and operational report |

Modified integration files:

| File | Change |
| --- | --- |
| `lib/db/src/schema/index.ts` | Export new table definitions |
| `lib/db/package.json` | Export the safe shared organisation contract |
| `artifacts/api-server/src/routes/index.ts` | Mount the organisation router after existing authentication |
| `artifacts/data-app/src/App.tsx` | Add the existing HRMS-protected page route |
| `artifacts/data-app/src/components/layout.tsx` | Add Company Organisation Chart navigation |
| `artifacts/data-app/src/lib/hrms-api.ts` | Invalidate chart queries after successful relevant HRMS writes |
| `artifacts/data-app/src/lib/recruitment-workflow-api.ts` | Invalidate chart queries after successful recruitment writes |

Several files already had unrelated uncommitted changes before this task. The modifications above describe only the organisation enhancement; pre-existing work was preserved. Existing employee, payroll, contract, authentication and LOS integration implementation files were not changed.

## 3 Database schema changes

| New table | Responsibility |
| --- | --- |
| `hrms_org_positions` | Stable UUID, title, existing department/subdepartment IDs, parent position, display order, capacity, active/retired status and timestamps |
| `hrms_org_assignments` | Stable assignment UUID, employee/position IDs, optional specific manager employee ID and assignment start/end timestamps |
| `hrms_org_change_sets` | Draft operations, base version, status, author, reviewer and review timestamps |
| `hrms_org_audit_events` | Actor, time, action, proposal reference and before/after values |

The SQL contains only table/index creation. It does not alter existing tables, insert employees, backfill assignments, update employment history, copy production data or change accounts. Foreign keys preserve referenced employees and organisation identifiers. A partial unique index permits only one current primary position assignment per employee. A position can have multiple distinct employee assignments up to its approved capacity. SQL checks reject self-links and invalid statuses/capacities; backend validation also rejects cycles and inconsistent references.

Applied targets were self-created loopback clusters owned by the test harness. Before DDL, `SHOW data_directory` was compared with the exact newly created cluster directory. Configured database URLs are removed from the harness process, and its database module is replaced with that owned connection. A private temporary backup is taken before the organisation migration. Backup restoration into a second database in the same owned cluster was executed successfully.

No configured workspace or production installation has occurred. Running a full Drizzle schema push is not part of this enhancement.

## 4 Features completed

- Sidebar page within the existing HRMS layout and permission boundary.
- Hierarchical cards, reporting connectors, names, current job titles, departments and validated PNG/JPEG/WebP data-URI photographs when present.
- Vacant positions and remaining capacity without dummy employees.
- Multiple employees in one equivalent position, preserving each employee ID.
- Branch and whole-chart expand/collapse; zoom in/out, reset, fit and pointer panning.
- Employee-name, current-title and organisational-title search.
- Department views with reporting ancestors retained for context.
- Restricted employee organisation profiles and an accessible HTML list.
- Responsive controls and a mobile chart viewport without page overflow.
- Full selected-chart PNG export, independent of camera position and branch collapse.
- Compressed A3 PDF export with overlapping horizontal regions and complete-card coverage; no names are cut across sheets. The full reference plus synthetic test branches produced a 17-page PDF.
- HR administration for positions, reporting parents, departments, subdepartments, capacity, retirement, assignments, specific reporting managers and vacancy proposals.
- Explicit proposal review/approval/rejection, stale-write protection and transactional audit records.
- HR reconciliation for unassigned, departed, department-mismatched and stale-manager assignments.
- PDF reference review and department mapping, without employee import or automatic matching.

Large PNGs are limited to 16,000 pixels per side and approximately 32 million pixels. Excessive exports return a readable instruction to filter by department. PDF exports are limited to 200 sheets and guard oversized raster surfaces.

## 5 Employee database integration

`GET /api/hrms/organisation-chart` reads approved positions and current assignments, then joins selected current employee fields and existing department references. The read uses a repeatable-read, read-only transaction. Responses use `Cache-Control: no-store`.

Only employees active under the existing directory rule (`exitDate` absent) can occupy new assignments. Department-specific positions require the employee's saved department to match. Company-wide positions can hold employees from any department. Departed or department-mismatched occupants are excluded from official occupancy; positions remain, and HR receives reconciliation entries.

Employee account reporting fields in `users` are not treated as employee-master relationships. Reporting edits occur through the approved organisation assignment/position model. No name/email matching links user accounts or PDF occupants to employee records.

This module never writes employee master, employment-history, payroll, contract or user records. Profile updates and transfers remain in the existing Staff Directory workflow. A transfer that invalidates an old assignment requires HR to approve an appropriate new position assignment; the module does not guess one from a title or overwrite the employee to fit a position.

## 6 Automatic synchronization verification

| Scenario | Executed result |
| --- | --- |
| Employee name, job title and photo changed through existing employee PATCH | PASSED — next chart read returned saved values |
| Employee transferred through existing employee PATCH | PASSED — employee left the old department position, another eligible occupant remained, and HR reconciliation identified the transfer |
| Approved destination position assignment | PASSED — employee appeared under Finance using the same employee ID |
| Reporting parent changed | PASSED — approved connector changed; invalid specific-manager links were rejected |
| New employee created through the existing employee API and assigned | PASSED — registered employee ID appeared in the chart |
| Resignation through the existing exit API | PASSED — employee record and assignment periods survived; the unoccupied position became vacant |
| Two employees in one approved equivalent position | PASSED — two identities occupied capacity two without duplication |
| Circular/self reporting and invalid references | PASSED — backend refused changes |
| Successful source mutations invalidate chart queries | PASSED — actual employee/reference client wrappers and recruitment-path invalidation were exercised |
| Reads and failed mutations | PASSED — did not invalidate chart queries |
| Open/reopen, explicit refresh and export | PASSED — current approved data loaded; export re-authorized and refreshed before download |

There is no recurring polling or background employee copying. Other users' changes are retrieved on page reopening, focus, reconnect or manual refresh. Continuous real-time push to an already focused browser is not implemented. Recruitment-created employees become eligible for HR's placement queue; approved position assignments are explicit.

## 7 Access control

Existing `requireAuth`, `requireModule("hrms")`, account approval, module grants and view-only rules remain the boundary. Approved HRMS viewers can view/search/filter, use chart controls, open the limited organisation profile and export the same permitted chart fields. They cannot read administration, the PDF occupant hints or the audit API, and cannot create/approve changes.

Only real users with `super_admin` or `hr_super_admin` roles administer the chart. Preview guest ID zero is excluded from administration. Writes also reject cross-origin requests. Proposal approval records the actual session user, uses a shared transaction advisory lock, checks the current structure version and locks employee rows while validating eligibility. Audit failure rolls back the structure and review status.

Responses omit NRIC, birth dates, personal phone/email, bank accounts, payroll/salary data, residential addresses, credentials and confidential documents. Photographs are restricted to bounded raster data URIs; remote URLs and SVG images are omitted. SVG text is escaped. Module errors are sanitized rather than exposing SQL parameters.

## 8 Test results

| Command or verification | Status | Actual evidence |
| --- | --- | --- |
| `pnpm run typecheck` | PASSED | Database library, API and frontend |
| `pnpm --filter @workspace/api-server build` | PASSED | Backend bundle created locally |
| `pnpm --filter @workspace/data-app build` | PASSED | Frontend built locally; existing source-map, mixed-import and large-bundle warnings remain |
| `pnpm --filter @workspace/api-server test` | PASSED | 44 tests; includes four new organisation tests and existing LOS token/client/route tests |
| `node scripts/org-chart.integration.mjs --browser --regression` | FAILED overall | 17 groups PASSED, two legacy payroll groups FAILED; 6,259 HTTP/semantic assertions and 53 Chromium assertions. Exit code 1 truthfully reflects the legacy failures |
| Organisation functional/security/synchronization/migration groups within that run | PASSED | Real Express app, real synthetic session cookies and owned PostgreSQL |
| Full reference geometry and exports | PASSED | 78 reference positions plus seven synthetic positions rendered; text/card bounds, complete PDF coverage, large PNG and 17-page PDF downloads checked |
| Simultaneous proposal approvals | PASSED | One approval succeeded; competing stale approval returned 409 |
| Injected audit-write failure | PASSED | Structure and review status rolled back; response contained no database error details |
| Legacy data integrity | PASSED | Existing synthetic employee/user/history/contract/payroll fingerprints unchanged by organisation writes |
| Backup restoration | PASSED | Restored pre-migration backup into a second owned database and compared protected-table fingerprints |
| Additive migration rollback/reinstallation | PASSED | Removed only new tables inside disposable cluster; old-table fingerprints remained unchanged; reinstall succeeded |
| `RECRUITMENT_REGRESSION=1 node scripts/recruitment-workflow.integration.mjs` | PASSED | 441 recruitment HTTP checks and 109 HRMS domain regression tests |
| `node scripts/freelance-payroll-pdf.test.mjs` | PASSED | Existing payroll PDF grouping, totals, signatures, pagination and bank-field regression |
| `git diff --check` | PASSED | No whitespace errors |
| Real LOS/OIDC provider exchange and live portal logout | NOT RUN | No live identity-provider traffic or credentials used for verification |
| Production schema/data reconciliation and production migration | NOT RUN | Production was not accessed |
| Configured workspace database installation | BLOCKED | Development/production isolation has not been proven for that configured target |

Machine-readable integration evidence and synthetic visual artifacts are in `.local/org-chart-qa/`, which is excluded from Git: `results.json`, `chart.png`, `reference-chart.png`, `export.png`, `export.pdf`, `reference-export.png`, and `reference-export.pdf`.

Two test-harness issues were corrected during verification: CDP must return Boolean readiness checks rather than DOM objects, and Chromium can overwrite downloads with the same name. Browser tests now normalize transformed heading text, inspect wrapped SVG text semantically and clear the owned download directory between export scenarios. A chart issue was also corrected: unchanged position arrays are retained across refreshes so focus refetching does not unnecessarily reset panning. Affected browser checks were rerun successfully. Large PDF export was improved to compress images and cover every card completely rather than cut labels at page boundaries; its geometry and actual downloads were rerun.

## 9 Regression verification and remaining issues

| Existing function | Status and scope |
| --- | --- |
| Employee Management | PASSED — existing create/PATCH/exit APIs, cookie permissions, directory rendering and navigation using synthetic records |
| Offer Letter Register and recruitment | PASSED — existing recruitment integration suite and Offer Letter Management browser route |
| Contract Administration | PASSED — external-contract fixture preservation, external administration GET and manpower browser route; not a complete external-contract editing journey |
| Payroll | PASSED — current supported request format created, signed and finalised a new synthetic batch; historical payroll row remained unchanged; payroll page and existing PDF regression passed |
| Older payroll integration scripts | FAILED — `freelance-payroll.integration.mjs` expected 409 but got 400; `payroll-workflow.integration.mjs` expected 201 but got 400 |
| Dashboard and navigation | PASSED — actual dashboard API and browser routes, sidebar link, mobile layout and return navigation |
| Existing approvals/training/reporting | PASSED within the executed recruitment suite and 109 HRMS domain tests; no claim of full browser coverage for every module |
| Authentication and LOS | PASSED for real local session/approval/module enforcement and existing mocked cryptographic integration tests; real provider exchange NOT RUN |
| Leave/attendance | NOT RUN — no standalone module identified in this source tree |

The two older payroll scripts omit `approverId` and `reviewerId` in batch creation. The existing payroll API already requires these fields, so validation returns 400 before the scripts' expected operations. The payroll route and both older scripts are unchanged from repository HEAD. They were run only after redirecting their hardcoded test connection, in memory, to the harness-owned cluster. The current-format payroll lifecycle passes. Updating those unrelated legacy scripts is outside this enhancement.

No unresolved organisation-module defect was found in the executed checks. Release limitations remain: HR must confirm the reference's placeholders and unusual reporting connections, verify actual employee IDs and approve department mapping/assignments. Future-dated exit semantics continue to match the existing directory rule; any change to that company policy requires separate review. Structural approvals apply immediately; scheduled future restructures are not implemented. Embedded raster photos are supported; arbitrary remote/file photo references are intentionally not fetched.

## 10 Production deployment readiness

Publishing is not recommended at this stage. The new source is implemented and tested in isolation, but the configured workspace installation, real employee reconciliation, live SSO exchange and the two unrelated legacy payroll test failures remain outstanding for release review. No automatic publishing or production migration is configured by this change.

Before any environment installation, an operator must establish and record that the target is an isolated development database, compare its endpoint against production, inspect its actual schema and make a protected full backup. Review the exact four-table migration and rehearse it against an isolated schema-compatible copy without synchronizing development and production. Verify old-table counts/fingerprints before and after. Production installation requires separate explicit approval and an environment-specific operational plan.

Development setup after environment verification:

1. Apply only `lib/db/migrations/20261111_company_organisation_chart.sql` in an explicit transaction against that verified target. Do not use a full schema push, a live-copy script or a seed/reset script.
2. Open Company Organisation Chart. HR administrators can map the reference departments, inspect the 78 reference positions and prepare a vacant structure draft. Confirm the HR non-executive, driver-to-driver and Operation Engineer branches before approval.
3. Approve the reviewed structure, then verify and assign existing employees individually. Names from the reference are hints only. Review the reconciliation list until approved placements agree with the authoritative employee records.
4. Perform acceptance testing with authorized HR users before separately requesting production installation/publication approval.

For application rollback, remove/revert only this enhancement's route, sidebar link, router/client integrations and new files using a reviewed patch that preserves other uncommitted work. Keep the additive tables and organisation audit records; the previous application does not depend on them. Do not restore an old full database over newer employee, contract or payroll activity as routine rollback.

The disposable test proves schema removal in dependency order (audit, change sets, assignments, positions) does not alter legacy tables, but that destructive cleanup is appropriate only for the owned test cluster. In an operational environment, archive the new organisation data and obtain separate authorization before removing those tables. Recovery from an actual database incident should restore the protected backup into a separate database first, compare integrity, and use an approved cutover plan.

Implementation and testing are stopped for review. No production migration or publication is authorized by this report.
