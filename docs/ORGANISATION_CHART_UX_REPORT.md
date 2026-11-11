# Organisation Chart usability enhancement

Implemented and verified in the running development preview on 11 November 2026. Open `/hrms/organisation-chart`, or use **HRMS → Company Organisation Chart**. Reload an already-open page to start in the new default view.

## Improvements

- Desktop defaults to a management overview rather than fitting 78 positions into one viewport. It derives leadership, executive branches and department entry points from the existing graph. The current reference produces 14 overview positions: CEO, five executive branches and eight department entry points. No employee assignment is hardcoded.
- Department and executive-branch selectors retain the actual management reporting chain and hide unrelated branches. Larger department views initially centre on the department head; a reporting breadcrumb retains leadership context while ancestors remain accessible above. Department buttons in the overview provide direct navigation. Full Organisation Chart and Reset to overview remain explicit options.
- Phones initially select the first available department, using the existing data order. Overview and full-chart options remain available. Toolbar controls wrap without horizontal page overflow.
- Detailed cards are 320px wide, use 18px wrapped position titles, 16px employee names, larger padding and safe existing photographs. Text labels distinguish leadership, senior management, department heads, managers, executives and team members. Vacancy styling also uses text/dashed borders rather than colour alone.
- Overview cards render as responsive HTML; detailed/full views reuse the dynamic SVG tree. Spacing is consistent and card heights account for complete titles/names. No critical text is truncated; full position and employee details remain keyboard-accessible.
- The detailed canvas uses native scrolling, mouse dragging, touch scrolling, zoom, reset, expand/collapse and readable fit. Automatic zoom is at least 85% on desktop and 100% on phones. Manual zoom ranges from 50% to 250%. Large hierarchies deliberately scroll instead of shrinking to illegibility.
- Global search returns selectable positions/employees. Selection chooses the relevant department or executive branch, expands the ancestor path, centres the card at 100% and highlights it. Company-root matches open the full chart. Search supports Enter, Escape, clear and reset actions.
- Position details show only permitted organisation information: complete title, department, reporting position, occupants, direct reports and status. Details resolve against current query data rather than retaining an outdated employee copy.
- Exports use current view or explicit full-company scope, refetch before export and ignore screen zoom/collapse. Scope appears in filenames and output labels. Pagination uses actual card width, covers every whole card and retains the reporting connectors. Long scope labels reserve header space.

## Files changed in this UI task

| File | Purpose |
| --- | --- |
| `artifacts/data-app/src/pages/hrms-organisation-chart.tsx` | Default view, metrics, navigation, search/reveal, safe details and export scope |
| `artifacts/data-app/src/components/org-chart-overview.tsx` | New responsive management overview using existing structure data |
| `artifacts/data-app/src/components/org-chart-canvas.tsx` | Readable zoom, scroll/pan, focus centring, highlighting and controls |
| `artifacts/data-app/src/lib/org-chart-layout.ts` | Scope selection, graph ancestry, tier labels, card geometry and SVG styling |
| `artifacts/data-app/src/lib/org-chart-export.ts` | Complete-card pagination, scope labels/filenames and long export headers |
| `scripts/org-chart.browser.mjs` | Updated navigation/pan assertions and added overview, search selection, position details and long employee-text coverage |
| `scripts/org-chart.integration.mjs` | Graph-derived overview/department/branch assertions and actual card-width export/overlap checks |
| `docs/ORGANISATION_CHART_UX_REPORT.md` | This completion report |

Earlier uncommitted reference-preview, backend and readiness changes were preserved. This UI task did not change API/authentication behaviour, data-fetching sources, employee records, assignments, hierarchy, database schema, payroll, contracts or deployment settings. No migration or publication was performed.

## Screenshots and visual review

Actual development preview screenshots, with the unassigned reference data:

- `.local/org-chart-ux/desktop-overview.png`: CEO, all five executive branches and all eight department entry points, with readable HTML text.
- `.local/org-chart-ux/department-view.png`: Engineering centred on its head and reporting positions, with the CEO/CTO chain retained above and in the reporting breadcrumb.
- `.local/org-chart-ux/full-chart-view.png`: the full-company mode at 85%, showing scrollbars and readable cards rather than a tiny whole-chart fit.
- `.local/org-chart-ux/mobile-focused-chart.png`: a selected department head centred and highlighted at 100%, with its connectors/reporting context.
- `.local/org-chart-ux/search-highlight.png` and `mobile-layout.png`: additional search/focus and mobile navigation evidence.

Visual review checked actual text readability, hierarchy/connector alignment, absence of overlap and page overflow, and meaningful viewport content. The first geometry run caught two overflowing reference titles; wrapping was tightened and both full-reference and long-employee-text checks passed after correction. Full-chart screenshots show a readable viewport into the larger graph, not all 78 cards simultaneously. Exports contain the entire selected structure.

## Test results

| Status | Command / scope | Result |
| --- | --- | --- |
| PASS | `pnpm run typecheck` | All workspace library/API/frontend TypeScript checks pass |
| PASS | `pnpm --filter @workspace/data-app build` | Production frontend build completes; existing non-fatal source-map, mixed-import and bundle-size warnings remain |
| PASS | `node scripts/org-chart.integration.mjs --browser` | 17 groups, zero failures; 6,262 HTTP/semantic assertions and 65 Chromium assertions |
| PASS | Same disposable integration/browser run | Auth/session/module/view-only enforcement, confidential-field protection, chart APIs, employee information retrieval, name/title/photo updates, transfer/reassignment, reporting changes, registration/resignation and vacancies |
| PASS | Same run, existing-module regressions | Employee Management, sidebar, HRMS dashboard, offer/recruitment routes, external contract and payroll navigation; current payroll creation/signing/finalisation. This is not exhaustive manual editing coverage for unrelated modules |
| PASS | Same run, geometry/export safety | Complete reference connectivity, correct graph-derived overview/branch/department selection, no card overlap, every position fully covered on a PDF sheet, complete title and long employee-name/job-title bounds, actual PNG/PDF downloads |
| PASS | `node .local/org-chart-final/ux-browser.mjs` | 54 checks against the existing development API/Vite servers: five branches, navigation, initial department-head visibility, reporting breadcrumb, search centring/highlight, details, zoom/pan/fit/reset, expand/collapse, mobile readability and four real exports; no browser exceptions; official positions unchanged |
| PASS | PDF/PNG file inspection | Full-company PNG: 12,378 × 2,586. Full-company PDF: 21 A3 landscape pages. Engineering PNG: 2,256 × 3,360. Engineering PDF: two A3 landscape pages. PDF scope headers verified with `pdftotext`; sizes/pages verified from PNG headers and `pdfinfo` |
| PASS | `git diff --check` | No whitespace errors |
| FAIL | Final unresolved tests | None |
| BLOCKED | Real employee placement acceptance | Official development structure/assignments remain unapproved; real populated-company visual acceptance requires HR placements. Synthetic occupied-card/synchronization tests pass |
| NOT RUN | Genuine live LOS sign-in, production migration/publication, unrelated exhaustive module tests and separate legacy payroll suites | Outside this frontend change; authentication is unchanged. Earlier legacy payroll passes were not repeated |

Integration mutations ran only against an owned disposable PostgreSQL cluster. The actual-development screenshot check verified the configured development cluster before using an existing development account and ordinary session login; it did not create employee records or write organisation/employee/payroll/contract/account-profile data.

Machine-readable evidence: `.local/org-chart-qa/results.json`, `.local/org-chart-ux/results.json`, `.local/org-chart-ux/export-checks.json`. Logs are `.local/org-chart-final/ux-typecheck.log`, `ux-build.log`, `ux-integration.log` and `ux-browser.log`. These local evidence directories are excluded from Git.

## Remaining limitations

- The official chart is still empty pending HR approval. Development therefore displays **Reference Structure — Not Yet Approved**, with no fabricated employee names or assignments. Screenshots of this dataset are structural previews; occupied employee cards were verified using synthetic records in the isolated suite.
- Large detailed/full trees require scrolling or panning by design. Fit maintains readable text rather than fitting every card onto one screen. The company overview provides the complete management summary without this navigation burden.
- The existing PNG pixel/memory limits remain. Extremely large charts may require a department selection or multipage PDF. PDF output is rasterized, so employee/card text is visually preserved but is not selectable as text.
- Existing approval workflows, synchronization refresh triggers and role permissions remain unchanged. No continuous server-push updates were added.
