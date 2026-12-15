# Employee Directory / Organisation Chart integration

## Update 15 December 2026: wide by grade and automatic Directory placement

1. **Wide by grade** is the default Chart layout for the Overview and Full chart. Each grade has one row, G1 (CEO) at the top and G14 (Intern) at the bottom; reports sit side by side, never stacked. A position whose people hold different grades is drawn once per grade. Compact, Detailed and Department Focus are unchanged. Code: `gradeLayout` in `artifacts/data-app/src/lib/org-chart-layout.ts`.
2. **Every active Directory employee appears.** An employee with no saved position is shown under the next grade up in their sub department, then the department's own roles (such as the HOD), then the department, then company wide staff. People tied for that place are joined by a dashed bridge and HR picks one. No grade, or no department below G4, goes under **Needs placement**. Nothing is written by this; it is computed on each read (`artifacts/api-server/src/lib/orgChartAuto.ts`).
3. **HR Admin edits from the card** (title and Reports to). The change saves at once as a change set that is approved in the same step, because the Directory record is already HR approved. Auto placed managers above the chosen one are saved with it. Only HR sees the "Reporting line set automatically" and "possible managers" hints. Code: `artifacts/data-app/src/lib/org-chart-placement.ts` and `components/org-chart-placement.tsx`.
4. Tests: `node --test scripts/org-chart-grade-layout.test.mjs` (no database).
5. **Departments never cross.** The top of a department goes to the leader it reports to: `hrms_departments.reports_to_employee_id` (additive, nullable; set in Reference Lists → Departments), otherwise a G1 to G4 leader whose job title names the department ("Chief Operation Officer" for Operation, "Deputy Chief Financial Officer" for Finance), otherwise the CEO.
6. **PDF export is one landscape vector page.** The whole selected chart is drawn as vector shapes and text (`svg2pdf.js` on jsPDF), so it stays sharp at any zoom and names can be searched. The page is the chart's own size, at least A3 landscape, always landscape, and scaled down only past the 14,400 pt PDF page limit (`onePageLayout` in `artifacts/data-app/src/lib/org-chart-export.ts`). Text uses Helvetica (WinAnsi), so letters outside Western European sets would not print. PNG export is unchanged.


## Final adaptive Compact optimization — 12 November 2026

This supersedes the earlier vertical-stacking layout measurements below. Compact now measures alternative sibling row/column arrangements for each subtree within an allocated width budget, choosing the shortest arrangement and then the narrowest equivalent. Executive width allocation favors taller measured branches so one narrow department does not dictate the whole chart height. CEO stays at the top and executive branches stay in one horizontal row. Position IDs, parent IDs, employee assignments and source records are unchanged. Detailed uses the existing detailed tree layout.

Cards retain 224px widths, complete wrapped 14px primary titles/names and existing details controls; unused card allowance was reduced by 12px and hierarchy gaps from 36px to 28px. Heights still grow for long names and multiple occupants. Connectors use reserved side gutters for later sibling rows and identify their exact parent/child IDs. The existing Fit/Reset, readable initial zoom, top anchoring, pan, search, focus and collapse behavior remain.

Same actual 78-position development chart, same 1440×1000 browser / 1140×705 canvas:

| Measurement | Previous Compact | Adaptive Compact | Reduction |
| --- | ---: | ---: | ---: |
| Chart width | 2,920px | 2,408px | 17.5% |
| Chart height | 3,125px | 2,328px | 25.5% |
| Scroll width | 2,535px | 2,096px | 17.3% |
| Scroll height | 2,711px | 2,027px | 25.2% |
| Initial zoom | 86% | 86% | Text size unchanged |

Same-viewport screenshots: `.local/org-chart-matching-live/balanced-before.png` and `balanced-after.png`. Tablet/mobile captures: `balanced-tablet.png` and `balanced-mobile.png`. These were visually inspected. Remaining scrolling is intentional to retain readable names; Department Focus and Company Overview remain available.

Verification executed after the change:

- `pnpm run build` passed workspace type checks/builds; final `pnpm --filter @workspace/data-app build` passed. Existing build warnings remain nonblocking.
- `node scripts/org-chart.integration.mjs --browser --regression`: 23 groups passed, zero failures, 12,496 HTTP/geometry assertions and 115 Chromium assertions. Tests now require both Compact dimensions to improve over the previous baseline. Exact 78-node/77-edge identity, non-overlap and complete unclipped Compact PDF tile coverage pass. Actual PNG/PDF downloads, zoom, wheel, reset/fit, pan, collapse/expand, search/filter/focus, Directory/approval/synchronization, permissions and existing payroll/contract-route/navigation regression checks pass.
- `node .local/org-chart-final/layout-after-browser.mjs`: 55 real-data checks passed at desktop, tablet and mobile sizes. All 78 real preview cards are nonoverlapping; all 77 exact reporting connections match the source; sampled connectors do not enter cards; orthogonal connectors from unrelated parents do not cross. Initial scrollTop is zero, primary text is at least 12 CSS pixels, and all card text stays within card bounds. No API errors or runtime exceptions. Actual 10 proposed Directory identities remain unchanged; no real employee or assignment writes.
- `node .local/org-chart-resume/storage-check.mjs`: 61 protected legacy tables unchanged; no invalid indexes.
- `git diff --check`: passed.

This refinement changes only the layout/SVG implementation, existing integration regression assertions and this handover. Employee matching/approval, reporting relationships, authentication, payroll/contracts and production databases were not modified. Nothing was published.

## Full-chart layout, fit and navigation — 12 November 2026

Full Chart now defaults to **Compact**. A **Compact / Detailed / Department Focus** selector reuses the existing full, department and executive-branch navigation. Detailed retains the 320px cards, employee photographs and secondary metadata. Compact uses 224px cards with complete wrapped titles/names, relevant placement status, accessible SVG descriptions and position/employee details controls. Leaf siblings are stacked; department subtrees use narrow columns without changing any parent ID. Executive siblings remain aligned below the CEO. Normal layout defaults remain Detailed for existing callers.

The old full layout spread all leaves horizontally, used large cards and depth gaps, and enforced an 85% fit floor independent of text metrics. Reentering Full Chart after a search focus could also retain a stale zoom/scroll position. The new full navigation recalculates a bounds-based fit, centers the hierarchy and preserves a 12px primary-text reading target (approximately 86% for 14px Compact text). Resize recalculates an automatically fitted view; manual zoom is retained until Fit/Reset. Reset restores Compact fit. Native wheel/trackpad scrolling and mouse dragging pan; Ctrl/Alt-wheel and pinch zoom at the pointer, with manual limits of 35–250%. There is one scrollable chart viewport, with scrollbars retained where needed.

Actual 78-position development chart, same 1440×1000 browser and 1140×705 chart viewport:

| Measurement | Before | Compact after |
| --- | ---: | ---: |
| Layout width | 10,848px | 2,920px |
| Layout height | 2,387px | 3,125px |
| Scroll width | 9,253px | 2,535px |
| Scroll height | 2,061px | 2,711px |
| Initial zoom | 85% | 86% |

Width fell 73% and layout area about 65%. Vertical lists increase total height by 31%; this deliberately trades extreme horizontal sprawl for readable department lists. The entire 78-position hierarchy cannot fit legibly on one screen. Company Overview and Department Focus remain the useful whole-company and closer-reading alternatives. Secondary badges/buttons are smaller than primary text; complete information remains in accessible details.

Before/after screenshots (same viewport) and Detailed/tablet/mobile captures are private under `.local/org-chart-matching-live/full-{before,after,detailed,tablet,mobile}.png`. Visual inspection confirms centered leadership and readable wrapped names; actual SVG text bounds and sampled connector paths additionally verify no clipped card text and no lines passing through cards. All 10 real Directory matches remain visible in their correct proposed positions. No real employee, assignment, reporting relationship or authentication data was changed.

Exports rebuild the complete selected layout from current source records, independently of browser scale, scroll and collapsed nodes. Compact PDF pages overlap vertically by the tallest card so staggered leaf lists cannot lose a card across a page boundary; shifted export headers preserve connector routing metadata. Both layout modes retain every reporting edge. Every one of the 78 Compact cards is proven whole on at least one PDF tile. Existing readable PNG size guards and multipage PDF sizing remain.

Executed validation:

- `pnpm run build`: passed type checks and workspace builds; existing source-map/chunk-size warnings remain nonblocking. `pnpm --filter @workspace/data-app build` passed after the final export change.
- `node scripts/org-chart.integration.mjs --browser --regression`: 23 groups passed, zero failures; 12,511 HTTP/geometry assertions and 115 Chromium assertions. Includes compact non-overlap, unchanged position/edge identities, complete PDF tile coverage, mode switching, calculated Reset, Ctrl-wheel zoom, drag, filtering, search, collapse/expand, actual PNG/PDF downloads, Directory/approval/synchronization, payroll, access controls and existing navigation.
- `node .local/org-chart-final/layout-after-browser.mjs`: 51 actual-data browser checks passed, including 1440×1000, 1024×768 and 390×844 views, primary-text size, SVG text bounds and connector intersections. No runtime exceptions or API errors. Real employee/assignment writes: zero.

No production migration or publication was performed. Existing HR mapping/approval and release gates below remain unchanged.

## Selected approval and Directory navigation — 12 November 2026

The existing interface now has a visible **Company Organisation Chart** shortcut in **HRMS → Staff Directory → Employee Directory**, plus a return link from the chart. Authorized HR administrators open **Review and confirm automatic matches** on the initial preview, or **Review automatic Directory matching** after a structure exists. The latter opens the review immediately.

The review table displays each actual Directory name, code and stable employee ID, saved department/team/title, proposed position, parent reporting role, parent occupants where available, and matching/review reason. Counters and expandable queues separate unique matches, explicit title mappings needing confirmation, conflicting/duplicate candidates, unmatched active employees and unmatched positions. Unapproved reference openings are labelled as unconfirmed vacancies.

Reviewers can select individual rows, select all unique matches or clear selection. **Correct mapping** opens the existing title/team mapping editor for that row; changes regenerate the preview and clear selection/consent. Specific employee or reporting-structure corrections continue through the existing individual assignment / structure review controls. Conflicting matches cannot enter automatic selected approval. The server accepts only current proposed employee IDs, rejects empty/duplicate/unknown selections and stale fingerprints, records selected IDs in the audit, and reuses existing transactional capacity/cycle/eligibility validation. Initial approval still explicitly covers the entire proposed structure and is blocked by unresolved department mappings. No database schema or authentication changes were added.

**Approve Selected Matches** saves the selected proposal and approves it through the existing HR-authorized API. Query invalidation and return to the official chart show approved names immediately. An unselected match remains unassigned. Approved employee data continues to resolve from Directory IDs; account-level managers are never used as employee reporting managers.

Fresh execution after these changes:

- `pnpm run build`: passed type checks and API/frontend builds (existing chunk-size warning).
- `node scripts/org-chart.integration.mjs --browser --regression`: 23 groups passed, zero failures; 6,400 HTTP/semantic assertions and 107 Chromium assertions. New coverage rejects empty/duplicate/noncandidate selections, approves exactly one of two synthetic candidates through the actual browser UI, checks the other stays vacant, verifies immediate rendering, and reads a subsequent saved Directory name change. Existing cycle, capacity, stale approval, permissions, payroll, contract-route and Directory checks also passed. All mutations used disposable owned clusters.
- `node --test scripts/org-chart-proxy.test.mjs`: passed.
- Actual development read-only reconciliation and browser acceptance: 82 records / 53 active / 10 reliable proposed matches / 43 unmatched active / zero conflicts. The real review table and selection controls passed 43 browser checks, including chart controls and PDF/PNG exports, with no runtime exceptions or API error responses. No real employee or assignment writes.

**Remaining gate:** HR must resolve R&D, verify the hierarchy/aliases and approve actual selected placements. The 68 unmatched reference positions are not certified vacancies; there are zero approved positions or assignments. Production database binding/schema, genuine LOS acceptance and separately authorized release remain pending. No production migration or publication was performed.

## Recovery update — 12 November 2026

This update supersedes the older verification/readiness statements below where they differ. The interrupted implementation was recovered in place: checkpoint `30b96f9`, 13 modified tracked files and four untracked matching/handover files were present before recovery. No existing changes were discarded. The prior session transcript is unavailable in this environment; recovery used Git, source files and retained private scripts/results under `.local/org-chart-final/`. Earlier matching unit and integration logs passed, but `matching-live-browser.log` recorded an unresolved browser timeout.

**Root cause and resumed fix.** The original reference preview deliberately contained no employee assignments. The development database has zero approved organisation positions and assignments. The interrupted work added a real Directory matching preview, but Vite's string-form `/api` proxy rewrote Host to the API target. Its POST requests therefore failed the organisation route's Origin/Host check with `Cross-origin changes are not permitted`. Direct API checks without a browser Origin passed, which concealed this failure. The recovery changes `artifacts/data-app/vite.config.ts` to an explicit proxy with `changeOrigin: false`. Organisation authorization and origin validation were preserved. A focused real Vite proxy regression test was added in `scripts/org-chart-proxy.test.mjs`.

**Actual development records.** A fresh read-only reconciliation evaluated 82 Directory records: 53 active, 29 inactive, 10 unique department/team/title matches, zero approved assignments, 43 unmatched active employees and zero ambiguous/conflicting employee matches. The 78-position proposed structure contains 68 unmatched positions. These are unverified template openings, not 68 confirmed vacancies; there are zero approved positions against which to certify a real vacancy count. R&D has no verified department mapping. No PDF names or synthetic identities are used as evidence of a real match.

**Running preview acceptance.** After the proxy fix, Chromium navigated from the actual Employee Directory to Company Organisation Chart, checked all 10 matched card names against the API report and the same Directory employee IDs, and passed 31 checks. Search, department filtering, expand/collapse, zoom, responsive layout and actual PNG/PDF downloads worked. The overview screenshot was visually inspected. Proposed placements and exports retain their HR-approval labels. No runtime exceptions occurred. No employee or assignment writes were made; the existing development login created only its normal session. Private results and screenshots remain in `.local/org-chart-matching-live/`, and the reviewable real-data matching proposal remains in the HR matching UI and private `.local/org-chart-final/live-matching-report.json`.

**Executed during recovery:**

| Command | Result |
| --- | --- |
| `pnpm run typecheck` | Passed across libraries, API and frontend |
| `pnpm run build` | Passed; existing frontend chunk-size warning remains |
| `pnpm --filter @workspace/api-server test` with configured database/delivery credentials removed from the child environment | 52 passed, zero failures |
| `node scripts/org-chart.integration.mjs --browser --regression` | 23 groups passed, zero failures; 6,389 HTTP/semantic assertions and 96 Chromium assertions, including payroll integration/signing, Directory, contracts, permissions and mocked LOS guards |
| `node --test scripts/org-chart-proxy.test.mjs` | One real Vite proxy regression test passed |
| `node .local/org-chart-final/live-matching-read.mjs` | Passed fresh actual Directory identity/name/context comparison |
| `node .local/org-chart-final/recovery-live-browser.mjs` | Initial run reproduced the origin failure; final run passed 31 real-data checks after the fix |
| `node .local/org-chart-resume/storage-check.mjs` | Fresh read-only verification: all 61 protected legacy tables unchanged against the retained installation receipt; 19 validated constraints and no invalid indexes |
| `git diff --check` | Passed |

Mutating tests use harness-owned disposable PostgreSQL clusters; synthetic results establish behavior only. Actual Directory synchronization evidence comes from the separate read-only reconciliation and running development browser checks. Contract/authentication regression coverage is limited to tested routes, access controls and existing navigation; exhaustive contract administration and genuine live LOS login acceptance were not run. No production migration or publication was performed.

**Remaining approval gates / NOT READY TO PUBLISH.** HR must resolve R&D and any team/title aliases, confirm the proposed hierarchy/reporting branches, review the 43 unmatched active employees and approve the initial structure plus reliable employee-ID placements. An ordinary user still sees a reference-only preview until assignments are approved. Existing approved assignments continue to read current Directory names, codes, titles and status; invalid transfers/managers are queued for review. The employee schema has no employee reporting-manager field; the approved manager lives on the organisation assignment. Account-level reporting-manager changes are not silently copied into employee relationships. New employee records become matching candidates; matching does not autonomously publish new assignments. Continuous cross-browser push is not implemented; refresh/focus/reconnect/source-save invalidation fetch current data. Production binding/schema and genuine LOS acceptance still need independent verification and separate release authorization.

Implemented and verified in development on 11 November 2026. Existing work was preserved, including workspace checkpoint `30b96f9` created during implementation. No production migration, publication, real employee assignment or employee/account/payroll/contract overwrite was performed.

## 1. Integration summary

The existing integration already used stable employee IDs and read current employee names/titles/photos. This enhancement completes the missing Directory assignment interface, searchable HR queues, authoritative assignment summary, safe employee metadata and subdepartment/capacity reconciliation. Neither module was rebuilt.

Employee Directory remains the person master. Organisation tables contain position structure, employee/manager IDs, assignment periods, reviewed proposals and audit history. They do not contain copied employee profile fields. Every official chart read resolves the current Directory record in a consistent read-only transaction.

## 2. Employee fields reused

| Directory field | Use |
| --- | --- |
| `employees.id` | Stable assignment/profile identity; never recreated or inferred from a name |
| `emp_code` | Human-facing selection, search and profile code; code changes retain the same employee ID |
| `full_name` | Current card, search, queue and profile name |
| `position` | Current Directory job title, separate from the approved organisational role title |
| `department_id`, `sub_department_id` | Existing department/team names and placement compatibility |
| `employment_type` | Current permitted employment metadata in organisation profile |
| `exit_date` | Existing Directory active/inactive rule: a recorded exit removes active occupancy; no new status policy |
| `photo` | Existing authorised, bounded raster photograph projection |

Employment grades and compensation remain in their existing modules; the chart does not need salary bands or grade-derived compensation. NRIC, birth dates, personal contact data, bank/payroll information, credentials and confidential documents remain excluded from chart and assignment-queue responses.

## 3. Relationships reused

- `hrms_org_assignments.employee_id → employees.id` and `manager_employee_id → employees.id`.
- `position_id → hrms_org_positions.id`, including parent position, department, subdepartment and capacity.
- The existing partial unique index permits one current assignment per employee. An approved reassignment closes the previous assignment period, retaining history. Multiple eligible occupants are allowed up to the approved position capacity.
- Existing change sets, structure versions, transactional audit, employee locks and role/origin protections remain the write path. Saving a draft does not publish an assignment; explicit approval applies it atomically.
- Account-level `users.reportingManagerId` is not an employee reporting relationship and is not copied or modified. The new Directory section controls the employee's approved organisation assignment and manager through the existing proposal API.

## 4. Files created or changed for this integration

Some implementation files were included in the concurrent workspace checkpoint; this list records the feature work rather than only the remaining uncommitted diff.

| File | Change |
| --- | --- |
| `lib/db/src/org-chart.ts` | Safe metadata/summary contracts, shared department/team placement rule and transient review flag; no database schema change |
| `artifacts/api-server/src/lib/orgChart.ts` | Check saved employee subdepartment for team-specific positions |
| `artifacts/api-server/src/routes/orgChart.ts` | Read-through metadata, versioned administrator summary/queue, capacity conflict and manager reconciliation |
| `artifacts/data-app/src/components/org-chart-assignment.tsx` | New shared HR-only search/select/draft/review/approve/removal interface, summary and unassigned queue |
| `artifacts/data-app/src/components/org-chart-admin.tsx` | Reuse shared assignment controls; preserve existing position, vacancy, proposal and audit workflows |
| `artifacts/data-app/src/pages/hrms-employees.tsx` | Add assignment section to existing employee editor; prevent placement while employee edits are unsaved |
| `artifacts/data-app/src/pages/hrms-organisation-chart.tsx` | Administrator summary, safe metadata details, code search and employee deep link to focused card |
| `artifacts/data-app/src/lib/org-chart-layout.ts` | Employee-code search and honest review-required card/export labels |
| `artifacts/data-app/src/components/org-chart-overview.tsx` | Show a review-required position distinctly from a vacancy |
| `artifacts/api-server/src/lib/orgChart.test.ts` | Subdepartment eligibility coverage |
| `scripts/org-chart.integration.mjs` | Summary, source fields, IDs, transfers, manager changes, reinstatement/capacity and confidential queue tests |
| `scripts/org-chart.browser.mjs` | Directory editor assignment, dirty-form guard, draft isolation, explicit approval, deep link, summary and source-preservation tests |
| `docs/EMPLOYEE_DIRECTORY_ORGANISATION_CHART_INTEGRATION.md` | This implementation and handover report |

Existing `hrms-api.ts`, `org-chart-api.ts` and recruitment client invalidation mechanisms were reused. Employee API business logic, employee schema, payroll, contracts, authentication settings and unrelated LOS modules were not modified.

## 5. Database migration requirements

**No additional migration is required for this integration.** All employee fields and organisation relationships already exist. No schema push, seed or production DDL was run.

Development has the existing four organisation tables installed. The previously prepared additive migration `lib/db/migrations/20261111_company_organisation_chart.sql` is still required if the verified production target lacks those tables; it must not be reapplied blindly or executed without separate approval. The actual published database binding remains unverified. The supplied live candidate was inspected read-only and is distinct from development.

## 6. Automatic synchronization behaviour

| Directory action | Chart behaviour |
| --- | --- |
| Name/code/photo change | Latest permitted values are read from the same employee ID |
| Job-title change/promotion | Current job title updates; approved position title/reporting structure changes only through HR approval |
| Department or team transfer | Incompatible old occupancy is hidden and queued for review; approve the new placement rather than rewriting employee details |
| Specific manager change | Save/approve the assignment's manager; that employee must actively occupy the parent position |
| New employee registration | Active record appears in the administrator-only Unassigned Employees list; no PDF-name assignment |
| Resignation/inactivation | Remove active occupancy while retaining employee, employment and assignment history; positions remain available |
| Return/reactivation | Valid existing occupancy can reappear. If another employee filled the capacity during absence, conflicting occupants are withheld, the position is labelled **Placement review required**, and HR resolves it explicitly. It is not falsely labelled vacant and no employee is chosen automatically |
| Successful employee/recruitment source save | Existing query invalidation refreshes official chart, administrator data and summary |
| Open/reopen/focus/reconnect/manual refresh/export | Existing read-through fetches current committed Directory information |

No duplicate manual employee entry, scheduled copy job or websocket service was introduced. Changes in another already-focused browser appear on its next normal refetch; continuous cross-browser push is not implemented.

Summary counts are computed from the actual database snapshot, not the PDF/reference preview: approved active positions, valid occupied positions, genuine vacancies, active employees without valid chart occupancy, and assignments requiring review. Capacity-conflicted positions are a separate review state, so occupied plus vacant need not equal total while a conflict is unresolved.

## 7. HR assignment workflow

1. Approve the organisational structure and department/team mapping first. A reference-preview card is not an approved assignable position.
2. Open **Employee Directory → Edit employee** as an existing HR super admin or super admin. Save any employee changes first, then reopen the editor. The assignment section reads the saved Directory data and blocks placement actions while the employee form is dirty.
3. Select an existing approved compatible position. Review the saved department/team, capacity, reporting parent and optional named manager. No employee employment fields are changed by these controls.
4. Select **Save assignment draft**. Check the saved employee ID, department/team, target position and manager shown in the draft; tick the confirmation and select **Approve assignment**. Server-side eligibility, capacity, stale-version and authorisation checks remain authoritative.
5. Use **Open Company Organisation Chart**. The employee-specific link opens the appropriate context and centres/highlights the current assigned card. A record with no valid approved occupancy receives a clear placement notice instead of a fabricated assignment.
6. Alternatively use **Company Organisation Chart → Manage employee assignments** or **HR administration** to search the Directory by code/name/title/department, review the unassigned queue and perform the same controlled workflow. Existing vacancy and removal operations retain history.

Authorised administrators see the five-count summary. Ordinary/view-only users cannot access the queue or assignment controls, and direct unauthorised API requests return 403.

The assignment section is implemented **inside the existing Employee Directory Edit Employee dialog**, not merely linked to an administration page. Both initial placement and subsequent changes to organisational position and named reporting manager can be drafted, confirmed and approved there. No second employee entry is required in the chart.

## 8. Actual test results

| Status | Command / check | Result |
| --- | --- | --- |
| PASS | `pnpm run build` | Workspace type checks and frontend/backend production builds |
| PASS | `pnpm --filter @workspace/data-app typecheck` and `pnpm --filter @workspace/data-app build` | Final frontend check/build after employee deep-link handling |
| PASS | `pnpm --filter @workspace/api-server test` in an isolated child environment | 46 tests, zero failures; includes team eligibility and existing mocked LOS cryptographic/client/route checks |
| PASS | `node scripts/org-chart.integration.mjs --browser --regression` | 21 groups, zero failures; 6,336 HTTP/semantic assertions and 83 Chromium assertions. Includes both actual payroll regression scripts |
| PASS | `node scripts/org-chart.integration.mjs --browser` — mandatory editor workflow extension | 19 groups, zero failures; 6,343 HTTP/semantic assertions and 96 Chromium assertions. Explicitly changes the same employee's position and named manager from the Directory editor, verifies old occupancy remains until approval, the new card opens immediately, the old role becomes vacant, exactly one current assignment remains, and the complete employee master record is unchanged |
| PASS | Same integration run | Current names, codes, titles, photos, departments, teams, manager relationships; new registration, resignation, return-to-work ambiguity, vacancy/multiple-occupancy rules; no duplicate IDs or conflicting chart occupancy |
| PASS | Same browser run | Directory loads and edits remain functional; dirty-form guard; draft does not leak; explicit assignment approval; direct focused chart link; actual summary; search/filter/zoom/expand/collapse/profile and real PDF/PNG downloads |
| PASS | Same security/regression run | Anonymous/pending/module/view-only/role/origin denial; confidential projection for both public chart and admin queue; employee, contract, offer, dashboard, payroll and LOS guard routes; payroll calculations/signatures/rejection/finalisation |
| PASS | `RRF_SEVEN_STAGE=1 RECRUITMENT_INDEPENDENT=1 RECRUITMENT_REGRESSION=1 node scripts/recruitment-workflow.integration.mjs` in an isolated child environment | 1,937 HTTP checks, 109 HRMS domain tests and 21 independent scenarios; no outbound messages |
| PASS | `node scripts/org-chart-release-check.mjs --check` | Read-only configured development/candidate identity and reconciliation; no installation or migration |
| PASS | `node .local/org-chart-resume/storage-check.mjs` | 61 protected development legacy tables unchanged against the installation receipt; 19 validated constraints, valid indexes and privileges |
| PASS | `node .local/org-chart-final/directory-preview-check.mjs` | Running development preview: actual summary 0 approved positions / 0 assigned / 0 vacancies / 53 eligible unassigned / 0 requiring review; separate reference count 78; no employee or organisation writes |
| PASS | `git diff --check` | No whitespace errors |
| FAIL | Unresolved executed tests | None |
| BLOCKED | Real HR placement acceptance | Positions and real assignments require HR decisions/approval |
| BLOCKED | Published deployment binding and genuine live LOS acceptance | Deployment control-plane access and authorised live user interaction are unavailable |
| NOT RUN | Production migration, publication, production restoration and exhaustive manual editing journeys in unrelated modules | Not authorised or necessary for this integration |

All business-data mutations in tests used disposable, harness-owned PostgreSQL clusters with configured/live database connections and external delivery disabled. Synthetic database backups restored into a second disposable database and new-table rollback/reinstallation also pass. No real development employee was edited for testing. Normal development sign-in uses an existing account/session; no user profile or role was changed.

Private evidence is retained under `.local/org-chart-final/directory-*.log` (including `directory-mandatory.log`), `.local/org-chart-qa/`, and `.local/org-chart-directory-ui/results.json`. These directories are excluded from Git. The assignment browser test compares the complete synthetic Directory record before/after initial placement and position/manager updates and verifies it is unchanged. The mandatory extension changes tests/documentation only, so previously passing payroll suites were not unnecessarily repeated.

## 9. Outstanding employee mappings

The inspected development database contains 82 employee records, including **53 active employees awaiting valid placement**. It currently contains **zero approved organisation positions and zero current assignments**. The integration is available; these real employees have not been placed automatically.

HR still needs to approve R&D mapping, the reference's HR Non-Executive, driver-to-driver and Operation Engineer branches, the initial structure, and actual employee/manager IDs. The earlier reconciliation found seven matching departments, 33 PDF placeholders, 22 unique name candidates and 23 named positions without a development match. Those are review aids, not approved identity matches. Production employee placements must be independently verified; do not copy development IDs or PDF names into production.

## 10. Production readiness

**Development integration is implemented and tested. Production is NOT READY TO PUBLISH.** The remaining release gates are unchanged: verify the actual published database/source binding and schema, obtain HR structure/placement approval, complete genuine LOS login acceptance, and separately authorise any required existing migration and publication. This integration adds no new migration or authentication configuration requirement.
