# Lenog HRMS

The HRMS module, split out of the Operation Department system (ODOS) into its
own project. Same stack: pnpm workspace, Express 5 API, React + Vite front end,
Drizzle ORM on PostgreSQL. It is **not linked** to ODOS — the two hold separate
copies of their data.

## What's in it

- **HRMS:** Dashboard, Employee Directory, Resigned & Attrition, End of Contract,
  Reference Lists (companies, departments, sub-departments, grades), Training &
  Competency, Recruitment Requests, Employee Satisfaction.
- **Admin:** Users (role, and HRMS edit or view-only), for super admins.
- **Sign-in:** only through Lenog (OpenID Connect). No passwords.

Not included (stays in ODOS): Offer Letters, Payroll Summary, statutory
calculations, record linking to manpower/HSE.

## First-time setup

1. **Database:** add Replit's built-in PostgreSQL to this project. Replit sets
   `DATABASE_URL`. Do not point it at an external database.
2. `pnpm install`
3. Create the tables: `pnpm --filter @workspace/db run push`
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
  Role, access, position and approval status change only on the Users page.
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

Lenog sign-in is normally not configured in the workspace — and can't easily
be, since Lenog's redirect URI points at the published domain. So the preview
has a second way in: **`/dev-login`**, a code and nothing else.

It is served only when `NODE_ENV` isn't `production`. The published site always
runs with `NODE_ENV=production`, so it has no way in but Lenog, whatever its
Secrets say — there is no flag that turns this on there.

1. Set `DEV_LOGIN_CODE` in Secrets to whatever you like. Leave it unset and the
   API server generates one at startup and prints it to the workflow console
   (`Dev login is on with a generated code: …`) — usable with no setup, but it
   changes every time the server restarts, which the dev workflow does on every
   code change.
2. Open `/dev-login`, enter the code, sign in.

While dev login is on, `/login` stops handing straight over to Lenog and shows
the choice instead — "Sign in with Lenog" plus a dev login link — since
otherwise it would bounce off to Lenog before the dev way in could be reached.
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
