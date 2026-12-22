# FTE & ICS Payroll Review & Approval

HR prepares the monthly FTE and ICS payroll per department from the Infotech Excel, one reviewer signs each department, and the CEO signs one report per company. Everything runs inside HRMS with HRMS sign in. Files are stored encrypted in the HRMS database; there is no separate document server.

## Before the first publish

1. **Secret.** In Replit Secrets add `FTE_ICS_FILE_KEY`: 32 random bytes in base64. Generate it in the Shell with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` and keep a copy somewhere safe outside Replit. Losing the key loses every stored Excel and signed PDF. Production refuses uploads without it; development uses a fixed test key.
2. **Database.** Run, in order, in the Development Database and then the Production Database SQL consoles: `lib/db/migrations/20261216_fte_ics_permissions.sql`, `lib/db/migrations/20261217_fte_ics_hod_departments.sql` (both skip what already exists), then `lib/db/migrations/20261218_fte_ics_payroll.sql`. All three are additive and safe to run again.
3. **People.** In **Admin → Users**, open each person, tick **FTE & ICS Administration** under Module Access, then under **FTE & ICS Payroll Roles** tick HR Payroll Initiator, one Department Reviewer seat, or CEO Approver, and save. Old HOD settings from the earlier build show as legacy and are cleared on save.
4. **Email.** Uses the same SMTP settings and sender as IC Payroll (`SMTP_*`, `MAIL_FROM`, `APP_URL`). Nothing extra to set.

## Roles

| Role | Who | Can do |
| --- | --- | --- |
| HR Payroll Initiator | Any number of HR staff | Open cycles, upload each department's Excel, mark a department not applicable, send for review, recall what they sent until the CEO approves, reopen after a return |
| Department Reviewer | Exactly one person per department | Sign or return their department, for both companies |
| CEO Approver | Exactly one person | Approve and sign each company report, or reject it naming the departments at fault |
| View only | Anyone with a View only grant | Read what their role allows; no actions |

Assigning a seat that someone else holds moves it to the new person; the editor lists the seats that will move before saving. The CEO cannot also hold a reviewer seat. A super admin cannot change their own grant. Nobody reviews or approves a department they sent.

Visibility: initiators and the CEO see every cycle; a reviewer sees only their departments; anyone else gets 404.

Dev login (development preview only, never in production): the default dev login account opens FTE & ICS with edit and HR Payroll Initiator rights without a grant. Signing as a reviewer or approving as the CEO still needs the real seat, so to test those steps sign in through dev login with that person's email.

If the screens or the Admin → Users editor say the payroll tables are missing, the migration has not been run in that database.

## Monthly flow

1. HR opens a cycle for one company (LPS or LSB) and one month. Each company and month pair is one cycle, and the two companies move independently.
2. For each of the five departments (Operation, Human Resource, Finance, Project, Sales Marketing & Tendering) HR uploads the Infotech *Monthly PayRoll Summary (Format 2) Report (By Individual)* or marks the department not applicable with a reason. One file covers one department, FTE and ICS together.
3. The file is read in the browser and checked again on the server. Every column, every addition and deduction item, and every employee line is kept.
4. HR sends the department. The reviewer receives an email, opens the department report (summary sheet then every employee line) and signs or returns it with a reason.
5. When every department is reviewed or not applicable (at least one reviewed), the company report goes to the CEO by email.
6. The CEO approves and signs, or rejects with a reason and ticks the departments at fault. Only those departments go back to HR; the others keep their sign off. When the returned departments are reviewed again, a new report round goes to the CEO.
7. On approval the signed PDF is stored encrypted, HR is emailed, and every employee line goes into **Approved Payroll**.

### Remark

The HR initiator may type a free text remark for each department (for example prorated salaries for new joiners), next to the Excel upload. It is saved with the draft, goes with the send, and is then locked with that version (change it through a recall). The department report prints it in red as "*REMARK:" under the summary, above the signatures. The company report prints one combined remark section with each department's remark under its name. Reviewers and the CEO also see it on the payroll page. The CEO has no remark of their own.

### Recall (before the CEO approves)

Only the HR person who sent it can recall, always with a written reason, and only until the CEO approves. After approval nothing can be recalled.

1. **A department** that is with its reviewer, or already reviewed while the cycle is still being prepared: it goes back to a draft with its lines kept. A signed review of that version no longer counts; the next send is a new version for the reviewer to sign. The reviewer is emailed with the reason.
2. **The company report** while it is with the CEO: anyone who sent one of its departments can recall it. The round closes as recalled (kept in the history), every department goes back to a draft with its lines kept, and each is sent and reviewed again. The CEO and the reviewers who had signed are emailed with the reason.
3. A recalled draft keeps its Excel and lines for HR to edit. **Remove Excel** takes the file and its lines off the draft (the file itself stays in the record), so HR can upload afresh.

Needs `lib/db/migrations/20261221_fte_ics_recall.sql` (widens the CEO round decision check to accept `recalled`; safe to rerun).

## Excel checks

| Check | Result |
| --- | --- |
| Company in the file differs from the cycle | Error, cannot send |
| Month in the title differs from the cycle | Error, cannot send |
| Employee lines do not add up to the Total row | Error, cannot send |
| Total Cost + HRDF line does not equal Total Cost plus HRDF | Error, cannot send |
| A line's Nett Wages differs from Tot Sal + Additions − Deductions − employee EPF, SOCSO, EIS, PCB, CP38, Zakat − SKBBK | Warning; HR must tick that they checked it |
| A line's Total Cost differs from Tot Sal + Additions − Deductions + employer EPF, SOCSO, EIS, PCB | Warning; HR must tick that they checked it |
| Negative amounts | Warning; HR must tick that they checked it |

## Reports

The company report (to the CEO) and the department report (to the reviewer) share one A4 landscape layout:

1. Page 1: summary by department (Pax, Tot Sal, Additions, Deductions, employee statutory, Nett Wages, employer statutory, HRDF, Total Cost, Total Cost + HRDF, Reviewed by) with a grand total, then REVIEWED BY boxes per department and the APPROVED BY Chief Executive Officer box. A stored signature image is used when the person has one, otherwise "Confirmed electronically in HRMS".
2. Following pages: one section per department with every employee line, addition and deduction items, and the department total.

FTE and ICS are not split; totals are overall.

## Approved Payroll and Staff Payroll Tracker

**Approved Payroll** lists every employee line from approved reports, filtered by company, month range, department and name or code, with Excel export.

**Staff Payroll Tracker** (initiators and the CEO) compares one month against the Employee Directory. These are warnings only and never block anything.

| State | Meaning |
| --- | --- |
| Paid | In an approved report for the month |
| In progress | In an uploaded file not yet approved |
| Not included | Active FTE or ICS staff in the directory (joined by month end, not left before the month) who appear in no file for either company |
| Not in directory | A payroll line that matches nobody in the directory |

Lines are matched on employee code, ignoring dashes and leading zeros (LENOG001 matches LENOG-001), then on name. The directory has no company field, so "not included" looks across both companies. Interns, name only matches, staff who left before the month, staff joining after it and anyone paid more than once in the month are flagged on the line.

## Records that cannot change

Database triggers keep the history append only: events, stored files and approved lines cannot be edited or deleted; a department version is frozen once reviewed; a CEO round is frozen once decided; cycles and departments cannot be deleted. Permission changes and denials are written to `fte_ics_audit`.

## Where the code is

| Part | Path |
| --- | --- |
| Shared rules (parser, checks, totals, statuses) | `lib/db/src/fte-ics.ts` |
| Tables | `lib/db/src/schema/fteIcsPayroll.ts`, migration `lib/db/migrations/20261218_fte_ics_payroll.sql` |
| Permissions and session | `artifacts/api-server/src/routes/fteIcs.ts` |
| Cycle API | `artifacts/api-server/src/routes/fteIcsPayroll.ts` |
| Encryption, email, PDF, directory matching | `artifacts/api-server/src/lib/fteIcsCrypto.ts`, `fteIcsMail.ts`, `fteIcsPdf.ts`, `fteIcsStaff.ts` |
| Screens | `artifacts/data-app/src/pages/fte-ics-administration.tsx`, `artifacts/data-app/src/components/fte-ics/` |
| Tests | `artifacts/api-server/src/lib/fteIcsRules.test.ts` |

The earlier secure workspace build (`fte_private` schema and its database roles) is no longer used by the app. It was left in place in the database and can be removed separately once nothing depends on it.
