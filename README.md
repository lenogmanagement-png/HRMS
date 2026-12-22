# Lenog HRMS

The HRMS module, split out of the Operation Department system (ODOS) into its
own project. Same stack: pnpm workspace, Express 5 API, React + Vite front end,
Drizzle ORM on PostgreSQL. The two hold separate copies of their data; the
one link is the external manpower table, which HRMS sends to ODOS (see
[External Administration](#external-administration)).

## What's in it

- **HRMS:** Dashboard, Employee Directory, Resigned & Attrition, End of Contract,
  Reference Lists (companies, departments, sub-departments, grades), Training &
  Competency, Recruitment Requests, Employee Satisfaction.
- **Admin:** Users (profile details, role, and HRMS edit or view-only), for super admins.
- **Sign-in:** only through Lenog (OpenID Connect). No passwords.
- **Tutorial:** interactive lessons on dummy data for new users; see
  [New user tutorial](#new-user-tutorial).

Recruitment-specific offer letters are now supported by the additive Recruitment &
Onboarding workflow, with separate CEO hiring and signatory offer approvals. This
does not integrate with or change ODOS. Other ODOS offer/payroll processes remain
outside this enhancement.

Not included (stays in ODOS): Payroll Summary, statutory calculations, record
linking to manpower/HSE.

## First-time setup

1. **Database:** add Replit's built-in PostgreSQL to this project. Replit sets
   `DATABASE_URL`. Do not point it at an external database.
2. `pnpm install`
3. Create the tables with `pnpm --filter @workspace/db run push`, then
   initialize payroll with `node scripts/migrate-freelance-payroll.mjs`.
4. **Lenog sign-in:** register this project in **published** Lenog's
   Superadmin Portal as a new system (dev Lenog issues different user ids, and
   links made against it later fail with a "linked to a different Lenog login"
   error). `<domain>` is this app's published domain:

   | Lenog setting | Value |
   | --- | --- |
   | Redirect URI | `https://<domain>/api/auth/sso/callback` |
   | System tile / launch link | `https://<domain>/api/auth/sso/start` |
   | Post-logout redirect URI (once Lenog supports sign-out) | `https://<domain>/login?signed_out=1` |

   Then set these Secrets: `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`,
   `SSO_REDIRECT_URI` (exactly the redirect URI above). Optional:
   `SSO_PORTAL_URL` (Lenog's system-selection page, for the Home button) and
   `SSO_POST_LOGOUT_REDIRECT_URI` (only if Lenog registers a different
   post-logout URI). Nobody can sign in until the four required ones are set.
5. Run the **Project** workflow (web on 24452, API on 8080).

## How sign-in works with Lenog

- **Lenog decides who may enter.** Opening HRMS from its Lenog tile, or any
  HRMS link, while signed in to Lenog signs you straight in and opens the page
  you asked for. Someone Lenog hasn't granted is told to ask a Lenog
  superadmin.
- **Accounts link once.** The first sign-in matches the HRMS account with the
  same Lenog-verified email. After that the link follows Lenog's user id, so an
  email change on either side doesn't break it.
- **New people start view-only.** Someone Lenog has granted who has no HRMS
  account gets one with HRMS view-only (salary bands hidden). A super admin
  gives edit access or a role on the Users page.
- **Profiles follow Lenog.** Name and email are refreshed from Lenog on every
  sign-in; phone, company and department too if Lenog sends them (it doesn't
  advertise them today). An email already used by another account is left
  alone and logged, and a name that already matches keeps its first/last split.
  Name and department edits saved on the Users page take precedence over
  Lenog's profile values. Role, access, position and approval status are
  managed on the Users page.
- **Signing out** ends the HRMS session. It will also end the Lenog session
  once Lenog publishes an `end_session_endpoint`; as of September 2026 it
  doesn't, so Lenog stays signed in and the next "Sign in with Lenog" is
  instant.
- **Sessions last at most 1 day** (12 hours idle). Lenog has no logout
  propagation, so removing someone's access in Lenog takes effect here within
  a day.

## Made-up data for the preview

`scripts/seed-dev-data.sh [--replace]` fills this project's database with an
invented workforce, so every screen and chart has something to show. Use it
instead of copying live data into the preview — the live tables carry NRIC
numbers and salary figures, and the preview is reachable by anyone who has the
URL and the dev login code.

Everything it writes is generated: names are assembled from two word lists,
emails end in `@example.test` (a reserved TLD that cannot receive mail), and the
NRIC numbers carry `88` where a real one carries its birth-state code, so none
of them can collide with a real identity number.

What you get: 4 companies (one retired), the 6 departments, 6 teams, 8 grades
with salary bands, 78 employees joined across 2018–today with exits and
contract terms, employment history, 34 recruitment requests spanning four years
in every status (Delayed and a dateless one included), 10 courses, 22 training
sessions, ~450 training records, targets for two years, and 4 survey rounds —
three closed plus one still collecting.

It runs under a fixed random seed, so the same workforce comes back every time:
a figure you noticed yesterday is still there today.

**Guards.** It refuses to run with `NODE_ENV=production`, prints the database
name and host before writing, and will not touch a database that already holds
employee rows unless `--replace` is given — which TRUNCATEs the HRMS tables
listed at the top of the script. `users`, `sso_identities` and `sessions` are
never cleared, so your own sign-in survives a reseed.

It also adds three demo accounts, insert-only, for dev login's **Sign in as**:
`hr.super@example.test` (sees salary bands), `editor@example.test` (HRMS edit)
and `viewer@example.test` (HRMS view-only).

## Testing with a live database copy

Development was refreshed from a read-only live snapshot on 3 November 2026.
The copy contains 31 tables and 3,095 rows, including 120 external manpower
records and 8 project locations. The newer document submission tracker table
is retained in development. The previous development data is backed up under
`.local/database-backups/`; backups are private and excluded from Git.

For another refresh, set `LIVE_DATABASE_URL` in the development workspace and
run `node scripts/copy-live-to-development.mjs`. The importer only writes to a
local development database, backs it up, stops its API, and verifies row
checksums and foreign keys before committing. Restart the Project workflow
afterwards. If the agent cannot see a newly saved Secret, run
`node scripts/prepare-live-database-connection.mjs` in Replit's Shell first;
the importer removes that private connection file after a successful copy.
Every table in development is replaced. `sessions` is left empty, because live
sign-in tokens would open the live site; sign in again through `/dev-login`. A
live table that development lacks is skipped only when it is empty.

The API's development launcher disables ODOS sync and SMTP so testing copied
records does not send updates or emails. Production startup is unchanged.

## Dummy IC payroll

Run `node scripts/seed-ic-payroll.mjs` to add 12 fictional contractors, 3 demo
categories and 120 payroll entries covering January–October 2026. Use
`--dry-run` to validate the data without saving it. The script refuses
`NODE_ENV=production`, adds missing demo records only, and can be rerun without
duplicates or overwriting existing records.

Open **HR Administration → Independent Contractor Payroll** and select **2026**.
Names, categories, reference numbers, NRICs and bank accounts are labeled
`DEMO`; remarks also identify dummy data. Examples cover hourly pay, overtime,
lump sums, allowances, deductions and approvals. Payment is decided when a
batch report is finalised.
Approval is decided on batch reports, not on individual register entries.
Historical demo entry approvals are not treated as batch approvals.
This script does not create users or initiate payments.

## IC payroll batch reports

**Import workbook** previews the Done and Pending counts and amounts from
the Payroll Summary sheet. Review the preview and confirm the import to
backfill payment information on existing workbook rows. A row with a missing
Grand Total can update a matched entry's payment information using its stored
amount. Workbook Done entries without a valid payment date are flagged for HR
verification. A confirmed batch payment remains authoritative for its date.

In **Payroll Register**, select entries outside a batch and choose **Create batch
report**. Save a report name, then click **Show report** in **Payroll Batch
Reports**. It opens an in-page modal with four pages, keeping the payroll page open behind it:

1. **Prepared by:** review the report and click **Sign as Prepared by**.
2. **Reviewed by:** sign the reviewed report.
3. **Approved by:** only a user with **Management** approval permission may sign.
4. **Finalisation:** an **HR payroll user** enters the expected payment date and
   clicks **Send for Payment**. Once the payment is completed, an authorised
   HR payroll user enters its actual date and clicks **Confirm Payment**.

Signing is sequential. Each signature records the signed-in user, their Position / Title and server
timestamp, with a copy of their registered signature image. If no image is
registered, the report stamps **Signed**. The uploaded Lenog company chop is
automatically overlaid on each signature, including the Signed fallback,
in the preview, printout and PDF. New signatures retain a copy of that chop.
Signed steps and finalisation cannot
be repeated. The PDF includes all three signatures and finalisation details.

Under **Admin → Users**, open a user’s settings and use **Signature depository
& payroll roles** to upload/remove a PNG/JPEG signature (up to 256 KB), assign
**Management** approval and/or **HR payroll finalisation**. Only super admins
can manage these settings. Signing/finalisation also require HR Administration
edit access. Changing a stored signature does not change already signed reports.

The register shows a green dot for entries included in a batch. Payment status
stays **Pending** through signing and finalisation and becomes **Done** on
payment confirmation. Older batches that were automatically marked done at
finalisation remain pending confirmation. Active and finalised batches lock
their entries against re-selection, editing and deletion. Batch creation and
signing use transactions and version checks to prevent duplicate actions.

When a batch is rejected, users with **HR payroll finalisation** and HR
Administration edit access can correct available entries in **Payroll Register**.
In **Payroll Batch Reports**, select **Rejected batches**, choose **View rejected
batch**, and select the entries to resubmit. Assign a reviewer and a Management
approver, then choose **Create and submit for review**. The replacement gets a
new batch number and a Prepared by signature and starts at Reviewed by. Follow
the links between reports to see the original rejection and each replacement.
Entries already assigned to a replacement or recorded as paid are unavailable
for resubmission from the original report.

HR can set a scheduled payment date in an entry before assigning it to a batch.

**Reviewer and approver.** Creating a batch asks for an **Approver** (required,
Management users only) and a **Reviewer** (optional, any user); both pickers
search the user list, and people without HR Administration edit access are
shown but can't be picked. Only the named reviewer can sign or reject
Reviewed by, and only the named approver Approved by. With no reviewer the
batch has no review step at all: it isn't in the report pop-up, the printed
report or the PDF. Batches created before this keep the old rules (anyone
reviews, any Management user approves).

**Emails.** Once Prepared by is signed, the reviewer is emailed, or the
approver when there is no reviewer; the approver is emailed after review; the
preparer is emailed when the batch is approved or rejected. Each email links
to the report. Email is off until these Secrets are set (any SMTP provider,
e.g. Microsoft 365 `smtp.office365.com`, port 587):

| Secret | Value |
| --- | --- |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` | The sending mailbox's SMTP server and login (required) |
| `SMTP_PORT` | Default 587; 465 also turns on SSL (`SMTP_SECURE=true`) |
| `MAIL_FROM` | The From address, if not `SMTP_USER` |
| `APP_URL` | The published address for links, e.g. `https://<domain>` (otherwise the address the request came in on) |

A super admin can check the setup with **Send me a test email** in the Create
batch dialog. A failed email never blocks signing; it is logged.

Before releasing a payroll update, run `node scripts/migrate-freelance-payroll.mjs --check`
against the deployment's PostgreSQL database. The check is read-only and lists
missing tables or columns. The API and migration command both use
`APP_DATABASE_URL` first and fall back to `DATABASE_URL`.
If the check reports missing schema, run `node scripts/migrate-freelance-payroll.mjs`
against that same database with a role that can create tables and alter the
existing payroll tables and `users`. Run `--check` again after migrating.

Validation: `node scripts/payroll-workflow.integration.mjs`, or
`PAYROLL_WORKFLOW_BROWSER=1 node scripts/payroll-workflow.integration.mjs` with
Chromium debugging available on local port 9222. Tests use disposable local
PostgreSQL storage, never the configured application database.

## External Administration

Under **HR Administration → External Administration**:

- **Manpower Database** — the master table of external manpower (CTR,
  freelance and others): who they are, which project location they are
  attached to, contract term and dates, level, basic salary, employer EPF, SOCSO
  and EIS, and allowances. Age is worked out from a 12-digit Malaysian IC number; for a
  passport or other ID it is typed in.
- **Document Submission Tracker** — select an ODOS contract name to see its
  inherited manpower list. Choose a centred, colour-coded monthly status: Not
  Available, Pending, Received, Returned or Approved. Only Approved counts as
  complete; all other statuses remain outstanding. Existing checked boxes become
  Approved. Changes save automatically. The default is the previous and current month, with
  inclusive From month / To month filters (up to 60 months). The overview shows
  last month’s outstanding count; click it to see names and contracts. Months
  outside contract start/end dates are N/A; missing dates leave that boundary
  open. Manpower missing from the ODOS contract export appears in **No contract
  assigned**. A person linked to multiple contracts appears in each, with one
  shared monthly status and a single entry in the overall outstanding count.
- **Project Locations** — the list behind the "Attached To" drop-down. A
  location still holding manpower cannot be deleted.

All follow HR Administration access (view-only users can read but not
change). Run `node scripts/migrate-external-manpower.mjs` once per database to
create or upgrade the tables, including monthly document receipts; it is safe to run again.


### ECS Payroll Process Tracking

Apply `lib/db/migrations/20261202_ecs_payroll.sql` and then `lib/db/migrations/20261203_ecs_assignment_revisions.sql` to the same PostgreSQL database used by the HRMS API before opening **External Administration → Payroll Process Tracking**. Both migrations can be rerun. Use the existing **HR payroll user** account flag and **HR Administration** edit grant to enable payroll operations. Super admins can authorise exceptions. Designated reviewers and approvers use distinct accounts with HR Administration edit access. Other HR Administration users see aggregate progress.

Import the first worksheet of an XLSX, XLS, or CSV master list. Staff ID, full name, and contract number are required. Set the effective date to when the assignment began or changed. Review the preview and confirm the import. Imports match on Staff ID and use Contract Number for the assignment. Repeated Staff IDs in a workbook and invalid rows are skipped. Absent staff and unmapped optional fields retain existing values. Confirmed imports are recorded in Audit history. Configure the contract and create a monthly cycle to snapshot the roster for the chosen cut-off. A payroll HR operator can refresh an unconfirmed roster.

Record timesheet receipt with a received date and an optional attachment. The submission rate uses timesheet receipts across the roster. For Basic Salary, confirm Payroll Inputs and Payroll Calculations Completed. For OT, complete the attendance and OT checks and record the attendance report. Resolve discrepancies before completing the run checklist. LOS calculates net payroll, provides a downloadable run summary, and rolls up costs on the dashboard. HR records summary review and approval as separate confirmations for each run. Assigned reviewer and approver information is displayed with the checklist. Payroll HR can confirm each run’s payment after its approval. Once all runs are approved, use **Payslip issuance** to tick individual staff or everyone on the contract roster, then save to confirm generation. Resolve issues before closing the cycle. Review, correction and approval messages appear in **Payroll Task Tracker**, along with current due and overdue reminders for the cycle initiator. Existing cycles that already use cycle-level approval retain that approval history and workflow.

If cycle creation reports that ECS payroll assignment storage needs an update, apply the assignment revisions migration to the database used by that API. Existing cycles and their saved rosters remain accessible while the update is pending.

Run `pnpm build` followed by `node scripts/ecs-payroll.integration.mjs` for the disposable PostgreSQL integration checks. Add `--browser` to test cycle creation, Excel upload and re-import in Chromium.

### ECS Payroll Review & Approval (Infotech upload, SOP sign off, CM link)

Apply `lib/db/migrations/20261216_ecs_sop.sql`, then `lib/db/migrations/20261216_ecs_sop_contract_links.sql`, then `lib/db/migrations/20261216_ecs_sop_multi_contract.sql` to the HRMS database (Production Database SQL console in Replit) before publishing. All are additive and safe to rerun. Until they are applied the screen answers 503.

Open **External Administration → Payroll Review & Approval**. HR Administration editors and Super Admins keep the **Reviewers and Approvers** lists. A payroll HR operator uploads the Infotech *Monthly PayRoll Summary Detailed Report (By Extra Classification)* once for **Basic Salary** and once for **OT** each month. Every classification heading starts with the ECS contract code (for example `C26-015 PCMSB WORKSHOP ...`), which is matched to the existing ECS contract whose number starts with that code. ODOS numbers contracts by the client's reference, so each code is linked once to its ODOS master contract: in the upload preview the first time, or under **Contract links** later (changing a link moves months already sent). A code may be linked to more than one ODOS contract; the first is the main one. Each worker then goes to exactly one of them: the Initiator picks it per worker in the preview (with a "Set all to" shortcut), prefilled from the same month's other phase and then from the worker's last month. The submission stays one combined payroll and the SOP form shows the combined total. Removing a contract from a code moves its workers' months already sent to the main contract. One file may hold several contracts. The upload is read in the browser, totals are rechecked on the server (Gross, Nett, subtotals and grand total), unknown workers are matched or registered into External Manpower, and one draft submission is created per contract and phase. Workers without OT must still appear in the OT file at RM 0.

Each submission follows the SOP: Initiator confirms and submits, the Reviewer forwards or returns, the Approver approves or rejects. Initiator, Reviewer and Approver must be three different people. A returned submission is corrected by replacing the file (a new version); a rejected one can be resubmitted as a new linked submission. Approval stores the final summary PDF with stored signatures. Every open, download and action is logged. The Payroll Process Tracking checks for summary review and approval now need the matching forwarded or approved submission.

When a worker has both Basic and OT forwarded for a month, the combined figures go to ODOS through the signed sync channel (`ecs_payroll_month.upserted`), one record per worker, and ODOS shows them in Payroll Summary tagged Reviewed, Approved or Rejected. ODOS can also pull the full set from `GET /api/integrations/odos/v1/ecs-payroll-months`.

Run `node scripts/ecs-sop.integration.mjs` after `pnpm build` for the disposable PostgreSQL checks of this flow (fake ODOS included).

### FTE & ICS Payroll Review & Approval

Before publishing, set the `FTE_ICS_FILE_KEY` secret and run `lib/db/migrations/20261218_fte_ics_payroll.sql` and then `lib/db/migrations/20261221_fte_ics_recall.sql` in both SQL consoles. HR uploads each department's Infotech Excel per company and month, one reviewer per department signs, and the CEO signs one report per company. See [docs/FTE_ICS_PAYROLL.md](docs/FTE_ICS_PAYROLL.md).

Signed Prepared by and Reviewed by boxes carry the preparer's and reviewer's saved signatures and the company chop (LSB and LPS, in `artifacts/api-server/src/lib/fteIcsChops.ts`), on the PDFs and on the department page.

#### Link to OPEX in the Admin system

The Admin system's OPEX module reads each CEO-approved company month as one grand total, Total Cost + HRDF of the company report, through a read-only endpoint:

`GET /api/integrations/opex/v1/fte-ics-payroll` with `Authorization: Bearer <OPEX_PAYROLL_SECRET>`

It returns only approved cycles, with the approved round's totals and their parts, and no employee lines. The Admin system pulls it every hour and files each month once. Set `OPEX_PAYROLL_SECRET` to a random value of 32 characters or more (`openssl rand -hex 32`). Use the same value as `HRMS_PAYROLL_KEY` in the Admin system's Secrets. Until it is set, the endpoint refuses every call.

### ODOS contract names for document submissions

Run `node scripts/migrate-external-manpower.mjs`, then
`node scripts/import-odos-contracts.mjs /path/to/odos-contract-manpower-export.csv`.
The CSV columns are **Contract ID**, **Contract Name** and **Assigned Manpower
IDs** (a JSON array such as `[239,240]`). The import validates every row before
writing, saves a private backup of the previous mappings, and can be rerun.
For contracts included in the file, names and placement assignments are replaced
with the exported values; contracts absent from the file are retained.

The tracker matches those placement IDs against each person's imported ODOS
links. Project locations remain separate. Empty contracts are still selectable;
people missing from the export remain visible under **No contract assigned**.
This is a CSV snapshot: subsequent ODOS assignment changes require reimporting
an updated export. The import does not change manpower or submission statuses.

### Termination (December 2026)

A person who leaves is **terminated**, not deleted, so their history stays.

- **Terminate** (row action, or **Terminate several** for a whole demobilisation)
  asks for the last working day, a reason and an optional note. Any HR
  Administration editor can do it; no approval step. The bulk form is all or
  nothing: if one person cannot be terminated, nobody is.
- **Reasons:** Resignation, Terminated by Company, Absconded (counted as
  attrition); End of Contract, Client Demobilisation, Death, Other (not
  attrition). Other needs a note.
- **Dates:** the last working day may be in the past (a warning shows above 31
  days back) or up to a year ahead. Until that day passes the person shows as
  **Leaving**, then **Terminated**. It cannot be before their contract start.
- **Change or undo** the termination from the Terminated tab; undo needs a
  reason. **Rehire** starts a new engagement after the last working day and
  keeps the earlier one in history. Adding a new person with the IC of a
  terminated one offers Rehire instead.
- **Contract Ended, No Decision** lists people whose contract end date has
  passed with no termination. Nothing is terminated automatically.
- **History** shows every terminate, change, undo, rehire and delete with who
  and when. The `external_manpower_events` table is append only (a database
  trigger refuses edits and deletes).
- **Delete** is kept for records added by mistake: super admin only, with a
  reason, and refused once a person has a termination, history or document
  submissions.
- **Document Submission Tracker:** months after the last working day show N/A.
- **ODOS:** the last working day and reason are sent with the record. ODOS keeps
  the person on the contract's Active Manpower, PO/SRF Tracker and Payroll
  Summary up to the month of the last working day, drops them from the month
  after, and sets them Inactive once the day has passed.

Run `node scripts/migrate-external-manpower.mjs` once on each database before
publishing; it adds the termination columns and the history table and is safe
to run again.

### Sync to ODOS

HRMS is the only editor of the external manpower fields; ODOS receives them and
decides everything else (contracts, placements, payroll, status). The code is
`artifacts/api-server/src/lib/odosSync.ts`.

- **Push.** Every add, edit or delete — and a project location rename, which
  re-sends everyone attached to it — writes an outbox row in the same
  transaction, then is POSTed to ODOS signed with HMAC-SHA256. A failed send
  is retried with backoff (up to hourly) until ODOS accepts it.
- **Pull.** ODOS can fetch the whole table at
  `GET /api/integrations/odos/v1/external-manpower` with
  `Authorization: Bearer <ODOS_SYNC_SECRET>`, for its first load and to repair
  anything missed while this autoscaled server was asleep.
- **Ordering.** Each record carries a `seq`; ODOS applies a change only if its
  seq is newer than the one it holds, so retries and overlaps are harmless.
- **What ODOS does with it** (agreed with the user, October 2026):
  - Links a person to their ODOS placements by the imported ODOS ids first,
    else by IC when exactly one HRMS person has it. A link, once made, stays,
    and a worker later added to another contract with the same IC follows it.
    ODOS never creates placements.
  - Overwrites on linked placements: position, location (attached to),
    Contract PIC (as ODOS's Contract Owner), contract start and end dates,
    phone and remark.
  - Does **not** overwrite name, IC number or basic salary: ODOS's claims and
    payroll match workers by name and use the IC (age) and salary directly.
    ODOS stores HRMS's values and shows them beside its own where they differ.
    Contract term, level, employer EPF/SOCSO/EIS and allowances are stored and
    shown only; ODOS calculates its own statutory figures.
  - A delete in HRMS sets the linked placements Inactive ("Removed in HRMS");
    the rows and payroll history stay.
  - A termination dates the linked placements: active up to the month of the
    last working day, Inactive from the day after. Undo puts them back to
    Active; a rehire leaves the earlier placements Inactive.
  - ODOS pulls the full list every 15 minutes while awake, and will not treat
    people as deleted from a snapshot that is empty, unreadable, or missing
    more than max(5, 25%) of them at once — it reports that to its admin.

Secrets (both required; the link stays off until they are set):

| Secret | Value |
| --- | --- |
| `ODOS_SYNC_URL` | `https://contract-finance-dashboard.replit.app/api/integrations/hrms/v1/external-manpower` |
| `ODOS_SYNC_SECRET` | A random value of 32+ characters, identical in ODOS's Secrets (e.g. `openssl rand -hex 32`) |

The Manpower Database page shows whether ODOS is receiving. Super admins also
get **Test connection**, **Send all again**, and **Import from ODOS** — the
one-time copy of ODOS's existing manpower from the `.json` file ODOS exports.
The import checks every record first and imports nothing if any is invalid;
people already imported are skipped, so re-uploading is safe. ODOS has no
contract term or level, so the super admin picks one for everyone imported, for
HR to correct afterwards.

## The company register

The group's legal entities live in the `companies` table, managed on
**Reference Lists → Companies**. A recruitment request names one by id
(`hrms_recruitment_requests.company_id`), so a rename reaches every record that
points at it rather than leaving stale copies behind.

Each entity has a legal name (unique), an optional short **code** for the
places the name doesn't fit — a table cell, a chart axis — and an optional
registration number. Readers fall back to the name when there is no code.

The register is *not* an HRMS list, which is why the schema comment calls it
workspace-level: contracts, offer letters and payroll all name a company too.
ODOS kept it under a System module this project doesn't have, so it sits with
the HRMS reference lists and the API gates writes on HRMS edit access while
letting any signed-in user read it — a gated read would leave an empty Company
dropdown that looks like "no companies registered".

**Retire, don't delete.** Setting a company inactive keeps it on the records
that already name it and drops it out of the picker for new ones. Deleting is
allowed only while nothing references it — for one registered by mistake — and
the API answers 409 naming the records in the way rather than surfacing a
foreign-key error.

## Dev login (development preview only)

The Project workflow serves the preview on port 24452 and the API on port
8080. The preview forwards same-origin `/api` requests to that API. Check
`/api/healthz` through the preview if its login page cannot reach the service.

The preview has a code-based login at **`/dev-login`**, linked from `/login`.
To use Lenog SSO in the preview, ask a Lenog superadmin to register
`https://<preview-domain>/api/auth/sso/callback` for the workspace's OIDC
client in the published Lenog portal. Set that exact URL as a workspace
Secret named `SSO_PREVIEW_REDIRECT_URI` and restart the Project workflow.
The workspace also requires `SSO_ISSUER`, `SSO_CLIENT_ID`, and
`SSO_CLIENT_SECRET` for that registration. The published deployment uses
`SSO_REDIRECT_URI`. Update the Lenog registration and the workspace Secret
if the preview domain changes.

It is served only when `NODE_ENV` isn't `production`. The published site always
runs with `NODE_ENV=production`, so it has no way in but Lenog, whatever its
Secrets say — there is no flag that turns this on there.

1. Set `DEV_LOGIN_CODE` in Secrets to whatever you like. Leave it unset and the
   API server generates one at startup and prints it to the workflow console
   (`Dev login is on with a generated code: …`) — usable with no setup, but it
   changes every time the server restarts, which the dev workflow does on every
   code change.
2. Open `/dev-login`, enter the code, sign in.

While dev login is on, `/login` links to dev login and offers "Sign in with
Lenog" when the configured callback belongs to the current preview origin.
The published site never has dev login on, so it still hands over as always.

**Sign in as** is optional. Blank signs you in as a `Dev Login` super admin
account (`dev-login@localhost`, or `DEV_LOGIN_EMAIL`), created on first use — a
real `users` row, so writes work, and it appears on the Users page and in Login
Monitoring like any other account. Give an existing approved account's email
instead to see the app with that person's role and access — the way to check
view-only or `hr_super_admin`.

Dev sessions last 12 hours. Ten wrong codes from one IP blocks that IP for 15
minutes (a workspace preview URL is reachable by anyone who learns it);
restarting the API server clears it.

Unrelated to `PREVIEW_OPEN_ACCESS` (see `middlewares/auth.ts`), which skips
login entirely with a guest that isn't a `users` row — reads work, writes that
record who made them fail. Dev login is the one to use when you need the app to
actually work.

## New user tutorial

A **Tutorial** button in the header (beside Home) opens the lesson picker; a
new user is also offered it once after their first sign in. Every lesson runs
on the real screens with invented data and saves nothing. It is open to every
signed in user, whatever their role, and in a lesson they act as an HR super
admin with both modules, so they can see work outside their own job. The
Users page is never taught.

Lessons (English and Bahasa Melayu): HRMS basics, Employee records,
Organisation Chart, HR Analytics Dashboard, Reference Lists, Training
sessions, Recruitment Request (raise, C-Level approval, HR acknowledgement,
first candidate), External manpower, Independent Contractor Payroll (batch
report, three signatures, send for payment, confirm), FTE & ICS payroll
(three lessons, one per role: HR prepares and sends a department, the
department reviewer signs, the CEO rejects one department and approves the
other company) and Employee Satisfaction. Each step checks what the learner
did and blocks until it is right; the answer is shown after three wrong
tries.

The FTE & ICS lessons are listed only for people who can open FTE & ICS
Administration for real, because payroll is confidential. Each plays its role
on invented payroll held in the browser (`src/tutorial/fixtures/fteIcs.ts`):
the demo Infotech files are read by the same parser as real uploads, so the
warnings and totals match what HR sees at work. In a lesson, Upload Infotech
Excel loads the demo file instead of opening the learner's own files, and
links to files and PDFs open nothing.

How nothing is saved:

1. While a lesson runs, the browser answers every `/api` call itself
   (`artifacts/data-app/src/tutorial/sandbox.ts`), from the data in
   `src/tutorial/fixtures/`. Nothing reaches the server except sign in checks
   and the learner's own progress.
2. The browser also sets the `hrms_tutorial=1` cookie. The API refuses any
   write that carries it (`middlewares/tutorial.ts`), except
   `/api/tutorial/*` and logout, so a call that slipped past the sandbox still
   cannot save. A second tab used for real work during a lesson is refused
   too, with a message saying why.
3. The only table written is `tutorial_progress` (user, lesson, completed
   at). Run `pnpm --filter @workspace/db run push` once to create it.

The dummy data (`src/tutorial/fixtures/data/captured.json`) is what the real
API answered on a database filled by `scripts/seed-dev-data.sh` and the IC
payroll seed: every id moved to 900000 and above, and every person and
company name marked DEMO. Reports signed in a lesson carry a DEMO chop and
DEMO signatures, never the real company chop. It loads only when a lesson
starts.

**Test:** `pnpm --filter @workspace/data-app run test:tutorial` plays every
lesson in Chromium and fails if any step does not pass, if a screen calls an
endpoint the sandbox has no data for, if any request leaves the browser, or
if the cookie is left set. It needs no database or API server. Set
`TUTORIAL_ONLY=<lesson id>` for one lesson and `TUTORIAL_SHOTS=<folder>` for
a screenshot of each step. Run it after changing any screen a lesson walks
through (`src/tutorial/lessons/`); a new step also needs a line in
`scripts/tutorial-plays.mjs`.

## Importing data from ODOS

Tables imported are listed in `scripts/hrms-tables.txt` (login sessions are
deliberately excluded). The file carries NRIC numbers and salary data: never
commit it, never send it through chat, delete it once the import is verified.

**1. Export — run in the ODOS project** (read-only on the source):

```bash
pg_dump "$SOURCE_DATABASE_URL" -Fc --no-owner --no-acl \
  $(sed 's/^/-t public./' scripts/hrms-tables.txt) \
  -f hrms-data.dump
```

(Copy `scripts/hrms-tables.txt` into ODOS first, or pass the `-t` list by hand.)
Note each table's row count so you can compare after import.

**2. Upload `hrms-data.dump` into this project, then import:**

```bash
scripts/import-hrms-data.sh hrms-data.dump
```

It refuses to run if the tables already hold data. To overwrite a previous
test import, add `--replace` (this drops and recreates those tables in *this*
project's database only). Afterwards it adds any newer tables/columns, maps
ODOS-only access to HRMS (HSE and DC super admins become users; grants for
modules other than HRMS are dropped) and prints row counts. Compare them with
the export, then delete the dump file.

## Access rules

- `super_admin` sees everything, including Users.
- `hr_super_admin` always holds HRMS with edit access, and is the only other
  role that sees salary bands and may import or permanently delete employees.
- `user` needs HRMS granted on the Users page, as edit or view-only.
  `moduleAccess = null` (never managed, e.g. imported from ODOS) means full
  access, deliberately.

## Recruitment & onboarding enhancement

The existing Recruitment Requests register remains at `/hrms/recruitment`.
Open **HRMS → Recruitment & Onboarding** for applications, interviews, separate
CEO/signatory approvals, private documents, onboarding, employee conversion and
reports. Before enabling workflow use, review and apply the additive
`lib/db/migrations/20261104_recruitment_workflow.sql`, followed by
`lib/db/migrations/20261104_recruitment_qa_hardening.sql`, through the normal
administrator change process, then configure company-scoped responsibilities and
templates. Existing users/global roles and historical RRF/employee records are
not backfilled or reset. The two recruitment migrations were subsequently installed on the verified
workspace development database with a private backup and unchanged-data checks
for all 34 existing tables. Live remains unchanged; production installation
requires its own reviewed release process.

- [Implementation plan](docs/RECRUITMENT_IMPLEMENTATION_PLAN.md)
- [Workflow specification and API contract](docs/RECRUITMENT_WORKFLOW_SPEC.md)
- [User and administrator guide](docs/RECRUITMENT_USER_GUIDE.md)
- [QA results and release limitations](docs/RECRUITMENT_QA_REPORT.md)

Validation: `pnpm run typecheck`, `pnpm run build`,
`pnpm --filter @workspace/api-server test`, and
`node scripts/recruitment-workflow.integration.mjs`. The integration suite starts
its own temporary PostgreSQL cluster with synthetic records, ignores application
database URLs and forbids external mail. It requires `initdb` and `pg_ctl`.
After building, `RECRUITMENT_INDEPENDENT=1 RECRUITMENT_REGRESSION=1 RECRUITMENT_BROWSER=1 node scripts/recruitment-workflow.integration.mjs`
also runs Chromium route/responsive/action-gate smoke checks; set CHROMIUM_BIN
if Chromium is not on PATH. No live SMTP, WhatsApp or ODOS messages are sent.

Development workflow launchers coordinate simultaneous Run actions through a
per-project/port lock. A duplicate workflow waits for the running server and
can take over when its owner stops, preventing duplicate API/Vite port errors.
Validate with `node --test scripts/development-workflows.test.mjs` (temporary
ports; no application database access).

The independent QA hardening migration includes a read-only normalised-identity
conflict preflight and a unique employee identity index. Review conflicts and
write-lock impact before applying it; it never rewrites or removes identities.
With all three QA flags enabled, the synthetic suite also exercises adversarial
permissions/state transitions and a complete eleven-stage browser journey.

Recruitment installation checks: `node scripts/migrate-recruitment.mjs --check`
(read-only). The `--apply` mode is restricted to verified local/Replit development
hosts, takes a private backup, and verifies existing records before committing.
It does not assign business responsibilities. Installer regression:
`node --test scripts/recruitment-migration.test.mjs` (self-created synthetic cluster).

### Recruitment Requests: seven-stage process

New recruitment work now starts in **HRMS → Recruitment Requests → New RRF**. The RRF popup contains seven stages on the left: Create Request, C-Level Approval/HR Acknowledgement, Candidates/Documents, Interview, Recommendation/Signatures, FTE/ICS Onboarding, and Finalisation/Staff Directory. The form contains one Site Allowance field. Historical eleven-stage applications and RRF records remain intact.

Configure Requester, scoped C-Level and HR assignments using **Recruitment Setup** on the register. Define company FTE/ICS lists in **Onboarding Checklists**. Approval authority is explicit; existing management flags do not confer C-Level authority. New-process notifications are in-app and do not represent candidate email delivery.

The additive migration `20261104_rrf_seven_stage_workflow.sql` follows the two earlier recruitment migrations. It is installed on the workspace development database with backup and unchanged-record verification; production has not been deployed. `node scripts/migrate-recruitment.mjs --check` performs a read-only installation preflight. The guarded `--apply` mode is restricted to known development targets and saves a private backup; production SQL requires separate operational review.

See [the user guide](docs/RECRUITMENT_USER_GUIDE.md), [workflow specification](docs/RECRUITMENT_WORKFLOW_SPEC.md), [implementation plan](docs/RECRUITMENT_IMPLEMENTATION_PLAN.md), and [QA report](docs/RECRUITMENT_QA_REPORT.md). Run the isolated combined QA with `RRF_SEVEN_STAGE=1 RECRUITMENT_INDEPENDENT=1 RECRUITMENT_BROWSER=1 RECRUITMENT_REGRESSION=1 node scripts/recruitment-workflow.integration.mjs` after building the frontend.

Super Admin and HR Super Admin can use **Super Admin Edit Mode**, beside top-bar Refresh in Recruitment Requests, to act on behalf of an assigned person with a recorded reason. Signatures and history retain the actual administrator, represented person and timestamp; stored signature images are never copied from the represented person. The mode is confined to existing seven-stage RRF actions and clears when leaving the register or reloading. See the user guide for setup and operation.

The RRF **C-Level Approver** field now selects approved HRMS editors directly from User Management. Choosing a person appoints them only for that RRF and its hiring recommendations; no prior C-Level setup role is needed and no global permission is granted. Sensitive-document permissions and protected C-Level self-approval remain separate.
