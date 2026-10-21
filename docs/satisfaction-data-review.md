# Employee Satisfaction data review — Development only

The seven-section layout is retained. No Production access, publishing, database migration, record deletion, or historical backfill was performed.

## What the audit found

Development has four rounds and 175 stored responses (45, 45, 49, and 36 by round). All 175 contain overall eNPS/ESI values but **zero question-level answer objects**. All are legacy employee-linked records, without import keys. Thus the empty categories are missing source data in the selected rounds, not evidence of 0% satisfaction. Previously, the Advocacy donut could display the recommendation score divided by ten. This fallback was removed: recommendation is not an answer to the Advocacy agreement questions.

The supplied original eNPS and ESI files each contain 18 valid submissions, dated **7 January–11 February 2026**. None of the existing rounds covers that period (December 2024, August 2025, April 2026, and September–October 2026). The files were not attached to those rounds or matched to legacy employees by position, comment, or inferred identity. A correct target round remains to be confirmed. All original comments remain preserved in their source files and all stored historical feedback remains unchanged.

## Corrections

- Original Excel questions now map by normalized questionnaire wording rather than fixed column positions. Reordering question/comment pairs preserves the imported answers. Organized eNPS questions map by question ID, so Q11 remains Advocacy even when its older column label says Culture.
- Category responses expose an explicit missing-question-data status and explanation. No category is inferred from overall scores. Original category percentages use valid Agree answers divided by valid Agree/Neutral/Disagree answers; legacy question items retain their previous scale.
- Recommendation distribution counts only validated scores: promoters 9–10, passives 7–8, detractors 0–6. Invalid legacy values are excluded from both numerator and denominator, including the trend.
- Key Findings compares categories within the same questionnaire. Fewer than two available categories, or tied available categories, produces an explanatory message instead of presenting a category as both highest and lowest.
- Both interfaces use shared respondent and response-rate conventions. Separate anonymous eNPS and ESI submissions are displayed separately; their sum is not called unique employees. Legacy unique-respondent counts are calculated internally from distinct existing employee links, without exposing identities or collecting new identity fields.
- Overall and department ESI use one shared percentage formatter in both interfaces, including legacy index ×20 fallback and genuine 0% results. Sidebar trends retain available percentage precision.
- Four-response suppression, private comments, anonymous Department-only entry, import validation/deduplication, and historical records remain in place.

## Reference-file results

These were verified through parsing, validated imports and reporting in an independent localhost Development test database; they were not imported into the configured database.

| Questionnaire | Category | Percentage Agree | Valid answers |
| --- | --- | ---: | ---: |
| eNPS | Culture & Environment | 94.4% | 36 |
| eNPS | Leadership & Teamwork | 90.7% | 54 |
| eNPS | Growth & Development | 88.9% | 36 |
| eNPS | Rewards & Well-being | 66.7% | 54 |
| eNPS | Advocacy & Company Promotion, including Q11 | 91.1% | 90 |
| ESI | Leadership & Management | 90.0% | 180 |
| ESI | Work Environment | 89.4% | 180 |
| ESI | Client & Service Delivery | 73.9% | 180 |
| ESI | Job Satisfaction & Role | 85.6% | 180 |

Recommendation distribution is **13 promoters, 5 passives, 0 detractors**, yielding **eNPS +72**. Original ESI has **610 Agree answers out of 720**, giving **84.7%**. As previously documented, HR has not confirmed an official ESI formula; these figures use the current percentage-Agree rule.

Importing both questionnaires into a combined isolated test round yields 36 submissions, 18 eNPS answers, 18 ESI submissions, and **unknown unique employees**, not 36 unique employees. Re-uploading the organized eNPS file detects all 18 duplicates.

## Response-rate limitation

The roster currently contains 71 active employees. `36 / 71`, rounded, reproduces the earlier 51%. Current active headcount is not a verified eligible-workforce denominator for an earlier survey. The database and reference workbooks contain no eligible-population snapshot or confirmed eligibility rule. Both interfaces now consistently display an unavailable response rate with the same explanation. A numerical rate requires HR's verified count, applicable date/round, and eligibility rule; none was invented from today's roster.

## Verification

- `scripts/satisfaction-followup.test.ts`: all nine reference category percentages, reordered original Excel columns, Q11, absent question data, sparse/tied findings, anonymous versus distinct legacy counts, missing eligibility and ESI percentage formatting.
- Existing reference-file, XLS/XLSX, and section unit checks, updated to prohibit recommendation-to-category inference.
- Extended API integration tests: all nine category charts after validated imports, cross-format duplicates, original feedback preservation, 0/1/3/4 response suppression, invalid recommendation scores, consistent sidebar/dashboard ESI and rates, mixed anonymous questionnaires, authorization, retries, concurrency, and unchanged legacy records.
- Chromium desktop/mobile checks: unchanged seven sections and nine donut positions, combined anonymous submission labels, unavailable eligibility, insufficient-data findings, sidebar-only import, duplicate confirmation disabled, Department-only form, private comments absent, and no page overflow or runtime exceptions.
- Workspace typecheck, frontend/API builds, and diff whitespace checks. Existing non-blocking frontend source-map and bundle-size warnings remain.

The configured Development database is fingerprinted before and after for rounds, complete response rows (including feedback and identity links), employees and user/permission records. Source reads use read-only transactions; test writes use an independent localhost database.

Final preservation checks matched all 175 responses, four rounds, 78 employees and four user/permission records. The existing API process was verified as `NODE_ENV=development` in this checkout, refreshed with the tested build, and its authentication gate returned HTTP 401 without a session. The main Development service remains running; temporary isolated QA services were stopped.
