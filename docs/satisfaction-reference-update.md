# Satisfaction module — Development update, 21 October 2026

Follow-up findings and corrections: [Development data review](satisfaction-data-review.md).

Unpublished. Production was not accessed or modified. No database migrations are required by this update: the existing `section_answers`, `import_key` and preview table are reused. No source records were imported, updated, backfilled or deleted. The configured Development database was inspected read-only; its schema alone was copied into an independent localhost test database.

## Module and reporting

Employee Satisfaction in the sidebar owns rounds, anonymous Department-only response entry, and the validated Excel preview/confirm importer. The dashboard importer and the older identity-based importer are removed. Original exports, organized eNPS files and the new anonymous template are supported. Blank rows, category banners and colour legends are excluded. Historical missing departments remain **Unspecified**, without joining current employee records to infer an assignment.

The Satisfaction dashboard has exactly the requested seven numbered sections: overall summary with seven tiles; five eNPS donuts; four ESI donuts; trend; recommendation distribution; aggregate category findings; and department scores. It excludes outstanding respondents and an action tracker. Both pages use the same stored responses and category definitions. Imports invalidate shared queries; visible dashboard queries also refresh automatically. Missing figures remain unavailable and missing trend points are not connected.

The 15 original eNPS agreement items and 40 original ESI items are stored individually, using new stable question keys alongside existing legacy keys. Q11 is assigned to Advocacy & Company Promotion regardless of its older workbook colour/header. Legacy answers and historical aggregate scores are retained. Original and legacy question scores are not blended within a category when original answers are available.

## Calculation and confidentiality

Traditional eNPS is `(promoters − detractors) / valid recommendation answers ×100`, with 9–10 promoters, 7–8 passives and 0–6 detractors.

**Pending HR confirmation:** the supplied Agree / Neutral / Disagree questionnaire has no authoritative ESI formula. Development uses percentage Agree among valid answers for original ESI and category satisfaction. Agree / Neutral / Disagree are stored as 5 / 3 / 1; these numbers are lossless labels for the original three response options, not a five-option questionnaire. Invalid intermediate values are rejected for original items. Overall ESI is aggregated directly from question answers before rounding, including genuine 0% results. The compatible stored 0–5 index is not used to reconstruct original percentages. Legacy-only results retain their earlier index convention, with provenance explained in reporting.

Department counts and scores are suppressed by the API below four responses, with separate eligibility per measure/category. Small-group section answer counts are also redacted. Manual entry stores no employee link and requires an existing department. A stable opaque response token prevents retry duplicates. Raw comments, respondent identities and completion lists are not exposed by reporting endpoints; historical comments remain stored privately. The importer retains original elaborations and open feedback, including the organized workbook's separate restricted-comments sheet.

## Import verification

Tests used the supplied reference files in an independent localhost PostgreSQL database:

- Original eNPS: **18 valid responses**, excluding the blank/legend rows. Recommendation distribution: 13 promoters, 5 passives, 0 detractors; **eNPS +72**.
- Organized eNPS: **18 valid responses**. When uploaded after the original in the same isolated test round, **18 duplicates, zero new responses**. Anonymous keys and all ratings match across formats.
- Original ESI: **18 valid responses**, 720 valid agreement answers, 610 Agree. Proposed ESI: **84.7%**, calculated before rounding the compatible stored index.
- XLS and XLSX anonymous-template parsing; all 55 original question mappings; corrected Q11; zero recommendation; blank/legend exclusion; formula rejection; invalid values; row limits and source row numbers.
- API validation, preview privacy, stored feedback equality, absent identity links, unknown departments, invalid original agreement values, view-only write denial, duplicate/retry/concurrent confirmation, closed rounds, 0/1/3/4 respondent suppression, genuine 0% ESI, and unchanged historical test records.
- Chromium desktop/mobile: seven numbered dashboard sections, nine donuts, sidebar-only import, anonymous original-questionnaire form, no confidential text, no horizontal page overflow or runtime exceptions. Browser file selection of the organized reference workbook also reports all 18 duplicates and disables confirmation.
- Workspace typecheck and frontend/API builds. Existing non-blocking source-map and bundle-size build warnings remain.

Read-only before/after fingerprints matched all four Development rounds, 175 complete responses (including historical feedback and identity links), 78 employees and four users/permission records.

Executable checks: `scripts/satisfaction-reference.test.ts`, `scripts/survey-excel.test.ts`, `scripts/survey-sections.test.ts`, `scripts/satisfaction-reference.integration.ts`, and `scripts/satisfaction-reference.browser.mjs`. Integration tests refuse remote databases and require empty survey tables. Do not run them against the configured Development database or Production.

## Decisions still needed before a real import or publication

1. Confirm HR's official ESI/category formula. The reference Read Me explicitly leaves this decision open.
2. Confirm the target round: the eNPS filename says 2025, but the supplied data's dates run January–February 2026 and its organized round says pending HR confirmation. No reference responses were committed to an existing Development round.
3. Supply round-specific eligible-population snapshots before reporting response rates. Current headcount is not substituted for a historical denominator.

Original exports have no source response IDs. Their generated instrument/ordinal references match the supplied organized workbook; import complete unchanged originals, without reordering or splitting. Stable anonymous IDs must remain unchanged for future uploads. Previously stored anonymous responses without import keys cannot be retrospectively deduplicated reliably; they are preserved. Separate anonymous eNPS and ESI exports must not be joined by guessed employee identity or assumed row correspondence. Confirm their round arrangement before importing both.

Publication remains subject to the user's explicit approval.
