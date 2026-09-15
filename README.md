# Lenog HRMS

The HRMS module, split out of the Operation Department system (ODOS) into its
own project. Same stack: pnpm workspace, Express 5 API, React + Vite front end,
Drizzle ORM on PostgreSQL. It is **not linked** to ODOS — the two hold separate
copies of their data.

## What's in it

- **HRMS:** Dashboard, Employee Directory, Resigned & Attrition, End of Contract,
  Departments & Grades, Training & Competency, Recruitment Requests, Employee
  Satisfaction.
- **Admin:** Users (roles and module access), for super admins.
- **Sign-in:** only through Lenog (OpenID Connect). No passwords.

Not included (stays in ODOS): Offer Letters, Payroll Summary, statutory
calculations, record linking to manpower/HSE.

## First-time setup

1. **Database:** add Replit's built-in PostgreSQL to this project. Replit sets
   `DATABASE_URL`. Do not point it at an external database.
2. `pnpm install`
3. Create the tables: `pnpm --filter @workspace/db run push`
4. **Lenog sign-in:** register this project in Lenog's Superadmin Portal as a new
   system (redirect URI `https://<this app's domain>/api/auth/sso/callback`),
   then set these Secrets:
   `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SSO_REDIRECT_URI`,
   and optionally `SSO_PORTAL_URL` (Lenog's system-selection page).
   Nobody can sign in until these are set.
5. Run the **Project** workflow (web on 24452, API on 8080).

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
project's database only). Afterwards it adds any newer tables/columns and prints
row counts. Compare them with the export, then delete the dump file.

## Access rules (unchanged from ODOS)

- `super_admin` sees everything, including Users.
- `hr_super_admin` always holds HRMS and is the only other role that sees
  salary bands and may import or permanently delete employees.
- Everyone else needs the `hrms` module granted on the Users page.
  `moduleAccess = null` (never managed) means full access, deliberately.
