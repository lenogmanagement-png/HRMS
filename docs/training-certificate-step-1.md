# Employee Training Directory: certificate duplicate correction

The certificate summary previously checked every eligible attendance row, while
training hours already counted only one row per session. A historical duplicate
with `certificateReceived: false` could therefore force `No` even when the row
used for training hours had its certificate marked received.

The only runtime change is to calculate required certificates from the existing
`unique` attendance collection in `summarizeTraining`. Hours, other summary
calculations, APIs, permissions, attachments and stored attendance are unchanged.

## Shared attendance rule

The directory calls the summarizer separately for each employee, with history
ordered by completion date descending, then record ID descending. Eligibility
requires completed attendance, a completion date within the reporting year that
is not in the future, and a completed linked session. After eligibility filtering,
the first row per session is used for both hours and certificates. Individual
records without a session link remain independent, even with matching names or
dates. No grouping by course is introduced, so separate deliveries and renewals
remain distinct.

Only selected records requiring a certificate contribute to certificate status.
All must be marked received for `Yes`; any missing required certificate yields
`No`; no required certificates yields `Not Applicable`. Historical received flags
do not override a selected record marked missing. Document uploads alone do not
mark a certificate received, preserving the existing workflow.

All historical rows and their attachments remain available in employee history.
The summarizer only reads its input; it performs no database writes or deletions.

## Verification

- `node --test scripts/training-directory.test.ts`: 8 tests passed. Covers stale
  duplicates, genuine missing certificates (same or separate sessions and
  individual records), eligibility, completed sessions, reporting year, future
  dates, applicability, unchanged hours/KPI calculations, unchanged input history
  and document references, and existing upload validation.
- `pnpm --filter @workspace/api-server run typecheck`: passed.
- `node scripts/training-certificate.browser.mjs`: passed against the Developer
  View frontend on port 24452 and local Chromium on debug port 9222. Every API
  response was intercepted with synthetic fixtures computed using the actual
  summarizer. Verified displayed Yes/No/Not Applicable, planned-to-completed
  session and certificate-received transitions, hours, both duplicate history
  rows and their attachment links, No filtering and refresh. No runtime errors.
  Screenshot: `tmp/training-certificate-developer-view.png`.

No database was accessed by these tests, no employee data or permissions were
changed, and nothing was published. Browser verification checks rendering with
synthetic API responses; it does not claim production deployment verification.
