# Lenog HRMS

The HRMS module, split out of the Operation Department system (ODOS) into its
own project. Same stack: pnpm workspace, Express 5 API, React + Vite front end,
Drizzle ORM on PostgreSQL. It is **not linked** to ODOS — the two hold separate
copies of their data.

## What's in it

- **HRMS:** Dashboard, Employee Directory, Resigned & Attrition, End of Contract,
  Departments & Grades, Training & Competency, Recruitment Requests, Employee
  Satisfaction.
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
