# Satisfaction Excel import — unpublished

Current implementation: [21 October Development update](satisfaction-reference-update.md). The earlier implementation details below are historical and may be superseded.

The upload area is in **Dashboard → Satisfaction**, above the shared round selector and existing summary cards. No additional Satisfaction page or module was created. The separate Employee Satisfaction page retains its legacy importer; its department table now displays withheld counts consistently with the corrected API.

HR super admins and super admins use: select an existing open round → drop/browse Excel → automatic validation → aggregate preview → Confirm import. The existing permissions middleware and an additional server role check protect preview, confirmation, and cancellation. Read-only users retain the existing charts without the importer. No role assignments were changed.

The downloadable workbook has a Responses worksheet and instructions. It maps Advocacy to the existing `npsScore`, Overall ESI to `esiScore`, and eight additional questions to the existing `sectionAnswers` question IDs. Blank ratings remain unanswered. Zero is valid for Advocacy. Invalid rows are skipped with Excel row numbers and clear reasons. Unknown/duplicate columns, formula cells, unsupported files and missing identification are rejected. Limits: 5 MB, 200 rows, first worksheet, and 90 KB of parsed response JSON per upload; split larger surveys into multiple files.

Each response needs an existing Employee Code or a stable anonymous Response ID. Employee duplicates are checked against the existing employee/round unique constraint. Anonymous source IDs are hashed and protected by a new round/import-key unique index. Duplicate rows are skipped within the file, against existing responses, and during concurrent confirmations. Existing anonymous responses without stable source IDs cannot be matched retrospectively; do not re-import those historical responses with new IDs.

Preview shows only aggregate statistics for valid new rows, nine section percentages, and skipped-row reasons. It never returns employee identities, source IDs, comments, or individual ratings. The existing scoring functions are reused. Traditional eNPS remains separate from section satisfaction percentages. Anonymous rows have no attributed department; identified responses snapshot the employee's department during validation. Existing department suppression and historical aggregate fallback remain unchanged.

Confirmation inserts responses and saves the receipt in one transaction. It locks the selected round, rejects rounds closed after validation, and never overwrites existing responses. Retries return the original receipt. Successful imports invalidate existing round, section, department, outstanding and dashboard caches. The UI reports imported, duplicate and invalid counts.

Temporary previews are user-bound database records with a 15-minute expiry so multiple autoscaled API instances can complete the same flow. Staging stores validated answers, internal employee IDs and hashed anonymous IDs; raw workbooks and source identity strings are not retained. Cancellation, round changes and unmounting remove staging; successful confirmation clears staged answers. Expired staging is inaccessible and purged on subsequent import requests. Each user can have at most 20 active stages. Staging is never included in survey statistics.

## Migration before starting the updated API

Apply `lib/db/migrations/20261020_survey_import.sql` to the intended environment before starting the updated API. It adds a nullable import key, an anonymous deduplication index, and the temporary preview table. It does not update, delete or backfill any existing responses or rounds. Existing section-answer migration remains a prerequisite. The migration was tested twice for idempotency in an independent localhost database; it has **not** been applied to the configured source database.

## Verification

- Workspace TypeScript checks and application builds.
- `scripts/survey-excel.test.ts`: real XLSX and XLS workbooks, all nine mappings, blank and invalid values, zero Advocacy, formulas, headers, size limits and row numbering.
- `scripts/survey-import.integration.ts`: synthetic-only localhost PostgreSQL, additive migration, API authorization, preview confidentiality, validation, duplicates, retry/concurrency safety, closed rounds, shared scoring, department suppression, dashboard statistics and historical preservation.
- Developer View browser QA: template download, file selection and drag/drop, validation messages, preview-before-confirm, save and chart refresh, repeat upload prevention, closed-round guards, mobile layout and view-only UI.

Source database access was read-only: schema-only export and before/after fingerprints of the four rounds and 175 responses. No source respondent data was copied into QA. All test writes used a separate local PostgreSQL instance with synthetic employees and rounds. Nothing was published.

## Resumed confidentiality and migration review — 20 October 2026

Completed the interrupted review without rebuilding the importer. Two remaining confidentiality defects were corrected: the separate survey department endpoint now requires four valid answers independently for NPS and ESI and withholds small-group totals; suppressed department section responses now redact their exact answer/respondent counts as well as their percentages. The dashboard correction remains in place. Company-wide scoring, historical aggregates, role assignments and import permissions are unchanged.

Focused verification passed:

- Five section-scoring unit tests and the XLSX/XLS parsing suite.
- Updated API integration tests for HR and view-only accounts at 0, 1, 3 and 4 responses; sparse NPS, ESI and optional section answers; section count redaction; summary/trend/department suppression; company historical fallback and department historical isolation; unchanged unrelated dashboard panels.
- Isolated PostgreSQL migration review: initial application with populated synthetic legacy rows, repeat execution twice before imports and again after responses and preview records exist, preservation of stored values, duplicate and concurrent-import prevention, retry receipts and failed-batch rollback. No source respondent data was copied into this database.
- Developer View frontend in Chromium, using actual Express session cookies and a separate runtime proxy with all API requests directed to the isolated database, without browser API interception. HR/view-only checks cover all six summary cards and nine donut charts, 0/1/3/4 responses, sparse answers and historical results. XLSX drag/drop and XLS browse imports update the cards/charts without reload, repeat uploads are blocked, the viewer cannot see the importer, and mobile layout passes.
- Workspace typecheck, API build, frontend production build and `git diff --check`. The frontend build emits non-blocking source-map and bundle-size warnings.

Evidence is retained in `tmp/survey-review-integration.log`, `tmp/survey-review-browser.log`, `tmp/survey-review-sections.log`, `tmp/survey-review-excel.log` and `tmp/survey-review-source-{before,after}.json`. Final read-only fingerprints match for all 175 source responses, four rounds and four complete user records, including permissions. The source has `section_answers` but still has no import column, preview table or import indexes.

At the end of the isolated review, the additive import migration was safe to submit for explicit approval and had not been applied to the configured database. The approved Development application is recorded below; Production remains outside this work.

## Approved Development migration completed — 20 October 2026

Development identity was established using the user's Replit Database interface verification, matching database name/OID/timezone and per-table fingerprints, and the distinct reported Development/Production record sets. The earlier aggregate fingerprint discrepancy was reproduced exactly: `to_json` yields `a53383db7aba40c4d109d5e232e3bc62`, while `to_jsonb` yields `5aa908c5c7764c9eb7a3cb023c573c95` on the same Development records.

A complete custom-format logical backup is held privately outside the repository/public directories at `/home/runner/.local/share/lenog-dev-backups/2026-10-20T01-33-01-230Z/development.dump`. The directory is mode 0700 and the archive/manifest are mode 0600. A successful restore into a new isolated database matched all 19 table fingerprints and 17 sequences; its SHA-256 and verification evidence are retained in the private manifest. Live session activity after that snapshot was excluded from the pre-application backup-age comparison; employee, survey and all other stored-table comparisons remained enforced.

Only `20261020_survey_import.sql` was applied to Development, with checksum verification, transaction boundaries, pre/post record comparisons and schema checks before commit. The nullable `import_key`, unique round/import-key index, preview table and expiry index are verified. All 78 employee records, 175 existing survey responses and four rounds match the pre-migration backup (the new nullable import field is excluded from the legacy-response comparison). The Development preview table is empty. No existing records were reset, deleted, overwritten or synchronized.

Focused checks passed in a separate synthetic-only database: XLSX parsing and upload payload, HR preview/confirmation, view-only write rejection, duplicate prevention, all nine section percentages and dashboard calculations (50% Advocacy, 60% other sections, traditional NPS 0 and ESI 3). No synthetic test records were added to Development. The Annual Training Budget migration remains unapplied. Production was not accessed or modified, and nothing was published. Production migration readiness and the separate Training Budget approval remain outstanding.
