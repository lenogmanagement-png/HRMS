# Satisfaction enhancement — unpublished

Current implementation: [21 October Development update](satisfaction-reference-update.md). The earlier implementation details below are historical and may be superseded.

Dashboard → Satisfaction and the separate Employee Satisfaction page now both contain
five eNPS and four ESI section cards, rendered by the same component.
All six summary cards, shared round selection, trend, department suppression,
outstanding respondents, imports, and response recording remain in place.

## Existing data and mapping

The existing schema has no questionnaire table or per-question answers. Each
`hrms_survey_responses` row contains a round, optional employee and department,
`npsScore` (0–10), `esiScore` (1–5), a comment, and timestamps. Rounds can also
hold recorded historical aggregates without individual responses.

Only the existing standard recommendation/NPS rating has a specific section:
it maps to eNPS → Advocacy & Company Promotion. Overall ESI stays in its summary
and trend; it cannot establish satisfaction with a particular role, leader,
working environment, or client service. Comments are never classified as ratings.
Historical aggregates are never copied into section cards.

Because no established section questionnaire was available, eight **new optional
questions** supply the other eight sections. These are proposed question wording,
not a claim about previously collected questions. Definitions live in the shared
`lib/db/src/survey-sections.ts` registry. Each stable question ID maps to exactly
one category and section; change IDs when changing the meaning of a question.

| Category | Section | Stored question / source | Question |
| --- | --- | --- | --- |
| eNPS | Culture & Environment | `enps_culture_v1` | I feel included and supported by our company culture. |
| eNPS | Leadership & Teamwork | `enps_teamwork_v1` | Our leaders and teams collaborate effectively. |
| eNPS | Growth & Development | `enps_growth_v1` | I have opportunities to learn and grow here. |
| eNPS | Rewards & Well-being | `enps_rewards_v1` | My rewards and well-being are supported at work. |
| eNPS | Advocacy & Company Promotion | Existing `npsScore` | Standard likelihood to recommend the company as a place to work (0–10). |
| ESI | Leadership & Management | `esi_leadership_v1` | I am satisfied with the guidance and support from management. |
| ESI | Work Environment | `esi_environment_v1` | I am satisfied with my working environment and resources. |
| ESI | Client & Service Delivery | `esi_client_v1` | I am satisfied with our ability to deliver quality service to clients. |
| ESI | Job Satisfaction & Role | `esi_role_v1` | I am satisfied with my role and responsibilities. |

New answers use 1 (least satisfied) through 5 (most satisfied), with an explicit
unanswered option. They are stored in nullable `section_answers` JSONB on the
**same existing response row**. One employee per round remains enforced by the
existing unique index. No responses are duplicated or backfilled. Existing
spreadsheet imports remain compatible and continue to accept overall scores.
Unknown question IDs and invalid answer values are rejected by the API.

## Calculation

For each selected-round section, average all valid recorded question ratings
as percentages of their maximum, then round once to one decimal place:

`percentage = round(mean(rating / maximum * 100), 1)`

The maximum is 10 for the existing NPS recommendation question and 5 for the
new section questions. This follows the existing ESI ×20 convention. An NPS
rating of zero is a real zero; missing, null, nonnumeric, nonfinite, and
out-of-range answers are excluded. There is no section percentage without
valid answers. Cards show "No data available."
Loading and API failures have separate states, including retry for failures.

These are satisfaction percentages, **not signed net promoter scores**.
The eNP summary still uses (promoters − detractors) / NPS answers ×100.
The ESI summary, response counts/rate, historical fallbacks and department
anonymity rules retain their existing calculations. The section API returns aggregates only, with no respondent identities or comments.
A department slice with fewer than four valid respondents for a section has its
percentage withheld; an explanatory message accompanies "No data available."

## Location, selection, filters and refresh

The nine cards appear after the existing six summary cards on Dashboard →
Satisfaction. The separate Employee Satisfaction page retains its existing
functionality and also uses the same chart component. Both pages share the
selected round in the query cache. The dashboard round selector updates section
cards, summary cards and department breakdowns; the trend continues to show all
rounds. Other dashboard panels are independent of the survey-round selection.

Section queries accept the dashboard department filter using the **response's
stored department snapshot**. Each section requires four valid respondents
before reporting a department percentage, following the existing department
anonymity policy. Company-wide percentages retain their original calculation.
Employment type and grade do not apply: neither was snapshotted on responses,
and joining today's employee attributes would misclassify historical answers.
The dashboard explains these filter limits beside the round selector.

The existing response form exposes all eight optional section questions and
the full advocacy question with its 0–10 scale. It records answers in the
currently selected open round (falling back to an open round only when the
selected round is not open). A single submission inserts a **single** response
row containing all answers. The Record button is disabled during submission.

Successful response recording invalidates section scores, round summaries,
department breakdowns, outstanding respondents **and dashboard queries**. Imports
invalidate the same relevant caches. Dashboard Satisfaction queries poll every
60 seconds while visible and refetch on window focus; round summaries also
refresh on focus and every 60 seconds. No full-page reload is needed.

## Permissions

Existing authorization is unchanged. Only users who already have HRMS write
access can record responses. The UI disables Record Response and Record for
view-only users; the existing server middleware continues to reject their
writes with HTTP 403. Read-only users can view the charts. No roles or module
grants were updated, and no new employee self-service permission was created.

## Database and release

The original enhancement added the nullable column in
`lib/db/migrations/20261019_survey_sections.sql`. A separate target database
needs this additive migration before starting the updated API. The follow-up
changes need **no additional migration**. Do not backfill historical answers.

Nothing has been published. During this follow-up, the configured source
database was accessed only for reads. Its schema and selected tables were
copied into an independent PostgreSQL instance on localhost for tests. All
submission tests, test rounds and test schemas used that independent instance.
All 175 source responses and four rounds are fingerprinted before and after
verification to check preservation of their complete stored content, including
section answers. No source responses, roles or historical aggregates are edited.

## Verification

- Five unit tests cover unique mappings, normalized ratings, invalid/missing
  answers, true zero, fractional answers and per-section anonymity thresholds.
- API integration checks source-data copies across all four existing rounds,
  validates 5 and 2 ratings → 70% satisfaction, and keeps traditional eNPS separate.
- New integration coverage checks department filtering, sparse-section
  suppression, unchanged employment-type/grade behavior, view-only write
  rejection, selected-round dashboard summaries and unchanged unrelated panels.
- Browser QA uses the actual Developer View frontend with all API traffic
  redirected to the isolated localhost test server. It checks all nine grouped
  cards, shared round selection, all eight answerable optional questions, full
  advocacy wording, a single submission, automatic chart/summary refresh,
  historical and empty rounds, department filtering and view-only controls.
- Workspace typecheck and frontend/API production builds are checked locally;
  no deployment or publishing is part of verification.

Run unit tests:

```sh
node --experimental-strip-types --test scripts/survey-sections.test.ts
```

Run API integration tests **against a disposable local database with the HRMS
schema and reference/employee/survey test data**, never against production:

```sh
node -e 'require("./artifacts/api-server/node_modules/esbuild").buildSync({entryPoints:["scripts/survey-sections.integration.ts"],outfile:"tmp/survey-sections.integration.cjs",bundle:true,platform:"node",format:"cjs",external:["pg-native"]})'
SURVEY_TEST_DATABASE_URL=postgresql://runner@127.0.0.1:55432/postgres node tmp/survey-sections.integration.cjs
```
