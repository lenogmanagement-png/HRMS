# LENOG HRMS — final production readiness

Assessment: **NOT READY TO PUBLISH**. Verified 11 November 2026 against source commit `e387875e3d55258b17af9f282878b53b31f5ac18` and the preserved working tree. No application implementation changes were needed. No production migration, configuration change, employee assignment or publication was performed.

## Requirement status

| Requirement | Status | Evidence / remaining work |
| --- | --- | --- |
| Chart functionality and employee synchronization | PASSED | Fresh disposable API/browser run; hierarchy, vacancies, transfers, reporting changes, registration/resignation, controls, mobile layout and actual exports. |
| Payroll regression | PASSED | Both actual legacy scripts pass as children of the fresh chart run. |
| Existing HRMS route/security regression | PASSED | Chart suite covers employees, offers, contracts, payroll, dashboard and LOS guards; synthetic sessions enforce approval/module/view-only roles. This is not exhaustive manual editing acceptance for every module. |
| Development database integrity and separation from supplied live candidate | PASSED | Distinct cluster identities; 61 protected legacy tables match the installation receipt; four valid installed chart tables. |
| Actual published database binding/provider/source revision | BLOCKED | `.replit` specifies Autoscale but contains no proof of selected production secrets or deployed revision; no Replit control-plane tools are connected. Follow the operator steps below. |
| Schema on supplied live candidate | PASSED | Read-only inspection succeeds: all four chart tables absent. This is not proof about an unverified deployment binding. |
| HR reconciliation preparation | PASSED | Fresh read-only development comparison, aggregate findings below, private record-level review file. |
| HR mapping and initial organisation approval | BLOCKED | R&D, reporting ambiguities, identity/title checks and all actual placements need HR decisions. |
| LOS configuration and automated authentication checks | PASSED | Twelve anonymous live checks plus 44 backend tests and chart session/role tests. |
| Genuine live LOS login/session acceptance | BLOCKED | Requires an authorised existing account and browser interaction. |
| Additive migration review and synthetic backup/rollback rehearsal | PASSED | Exact reviewed SQL/hash below; fresh synthetic restore and rollback groups pass. |
| Production migration target/backup/approval | BLOCKED | Must verify binding, scope and backup before authorising execution. |
| Production migration/publication/post-release acceptance | NOT RUN | Separate authorisation required; no action performed. |
| Global LOS logout | NOT RUN | No authenticated live test session; discovery supplies no end-session endpoint. |

No unresolved FAILED check was observed in this verification. The previous launcher timing fix and all earlier changes are preserved.

## 1. Verify the published database in Replit

The current resolver is `lib/db/src/env.ts`: **nonempty `APP_DATABASE_URL` wins, otherwise `DATABASE_URL`**. `LIVE_DATABASE_URL` is not a runtime fallback. A Neon hostname alone does not establish whether a database is Replit-managed or independently provisioned.

Use the existing HRMS project and deployment, without saving changes:

1. Open **Tools → Publishing**. Confirm the published app is `https://hrms-visual-identity.replit.app`. Note the current successful deployment identifier, timestamp and associated revision/checkpoint from its details/logs. If no revision is exposed, record that source identity still needs operator confirmation; do not assume workspace HEAD is published.
2. Select **Adjust settings → Production app secrets**. Privately inspect whether `APP_DATABASE_URL` is nonempty. If so, that is the selected connection for the current source; otherwise inspect `DATABASE_URL`. Compare the selected host, database and endpoint/project identity with the database you intend to use. Verify the published source has the same resolver. Do not edit/delete secrets or share full URLs, passwords or screenshots of revealed values. [Replit production secrets](https://docs.replit.com/core-concepts/project-editor/app-setup/secrets).
3. Open **Tools → Database → database menu beside All Databases → Production**, then **Settings**. Compare its connection endpoint/database with the selected published connection. Matching a managed entry supports Replit-managed production; a different `APP_DATABASE_URL` means the app can use an external target instead. Keep **My Data** read-only; if helpful, compare an already-known live record locally without exporting it. Do not enable editing. [Replit database identification](https://docs.replit.com/features/data-and-storage/development-and-production).
4. In the SQL interface for that **selected target**, run the read-only inspection below. Use the provider's SQL console if the selected database is external. A workspace Shell is not a production runtime and does not prove the published binding. Record only the fingerprint, database name, four presence results, selected variable name and managed/external determination.
5. Compare with development fingerprint `0de9ec6126f78358`. The supplied live candidate fingerprint is `b970f0f618e2976c`; it has no chart tables. A matching candidate plus verified binding carries the inspected candidate findings forward. If the actual target differs, inspect it afresh before any migration. If access to cluster identity is denied, retain BLOCKED status and obtain provider/operator identity evidence.

Read-only SQL, for the verified selected database only:

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';
SELECT current_database() AS database_name,
       current_setting('transaction_read_only') AS read_only,
       left(encode(sha256(convert_to(system_identifier::text, 'UTF8')), 'hex'), 16)
         AS cluster_fingerprint
FROM pg_control_system();
SELECT name, to_regclass('public.' || name) IS NOT NULL AS present
FROM (VALUES ('hrms_org_positions'), ('hrms_org_assignments'),
             ('hrms_org_change_sets'), ('hrms_org_audit_events')) AS t(name);
ROLLBACK;
```

All absent means installation is needed. Partial presence means stop for schema review. All present still requires definition, constraint/index and application-role privilege checks; presence alone is not migration equivalence.

Current evidence establishes separation of **development and the supplied candidate**, not yet development and the actual published binding.

## 2. Concise HR reconciliation

Source: `reference documents/Lenog Organization Chart 2026.pdf`, previously visually checked and unchanged in this task. Fresh comparison uses development organisation fields only; production employee identity/placements are unverified.

| Reference department | Existing development ID | Positions | Placeholder hints |
| --- | --- | --- | --- |
| Sales & Marketing | 2 | 5 | 2 |
| Tendering | 1 | 9 | 5 |
| Finance | 3 | 7 | 2 |
| Human Resources | 5 | 9 | 4 |
| Operation | 4 | 18 | 7 |
| Engineering | 7 | 7 | 6 |
| R&D | Unmapped | 2 | 2 |
| Project | 6 | 15 | 4 |
| Company/C-level, no reference department | None required by template | 6 | 1 |
| **Total** | | **78** | **33** |

- Development has 82 employee records; 53 are active under the existing exit rule. **All 53 active employees currently have no chart assignment.** Approved position and assignment counts are both zero.
- The 33 `Name`/`TBF` placeholders are vacancy hints, not verified live vacancies. There are no approved live chart positions from which to infer a confirmed vacancy count.
- Of 45 named reference positions, 22 have a single normalized-name development candidate; 23 have none. All candidates are active; none conflicts with a mapped reference department. A name match does not establish identity.
- Fourteen candidate job-title labels differ from the PDF position title. These are review items, not 14 proven incorrect mappings. No approved mapping exists to classify as correct or incorrect yet. Real employee titles remain authoritative.
- R&D branch: **CTO → R&D Head of Department → Technology & Product Manager**. Both R&D positions contain placeholders. HR must approve a distinct R&D department through normal HRMS administration, or explicitly approve another existing mapping. Do not silently map to Engineering. The template requires all department mappings before creating its draft.
- HR must review the Human Resources Non-Executive connections, driver-to-driver branch, and Operation Engineer → Administrative Supervisor → Documenter branch.

Private review: `.local/org-chart-final/hr-review.json` (mode 0600, parent directory 0700, excluded from Git). It lists each reference position/parent, candidate IDs and current fields, title-review flags, and every active unassigned development employee. `.local/org-chart-release/mapping-review.json` retains the reference comparison. Access these locally as authorised HR; do not publish or attach them to a public issue.

HR workflow: open **Company Organisation Chart → HR administration** in development using an existing real HR/super-admin account; review the private queue; approve department choices and ambiguous links; prepare/review the initial vacant structure draft; approve it; then draft and approve verified existing employee placements. Confirm each resulting chart/employee link. Production requires independent identity verification, not copied development IDs. No employee import, inferred placement or record overwrite is authorised here.

Unresolved employees can remain unassigned while approved positions render with vacancies. The current official chart safely displays its empty state until a structure is approved. Department transfers remove ineligible old occupancy from the displayed chart and queue reconciliation; they do not fabricate a new reporting placement.

## 3. LOS acceptance procedure

Fresh anonymous checks confirm the issuer `https://lenog-operating-system.replit.app/api`, discovery/public signing keys, Code/S256, state/nonce, secure HTTP-only flow cookie, callback host/path, anonymous employee protection, disabled production development login and rejected unsolicited callback. Exact callback:

`https://hrms-visual-identity.replit.app/api/auth/sso/callback`

Source inspection confirms `ssoAuth.ts` performs server-side code exchange with PKCE/state/nonce, matches established issuer/subject identities or verified email, retains HRMS role/module authority and creates a normal session. SSO sessions have a 24-hour absolute limit and 12-hour inactivity timeout. Session cookies are Secure in production, HttpOnly and SameSite=Lax. These source findings do not prove the published revision or successful live exchange.

Exact operator test:

1. Privately confirm the published `SSO_ISSUER` and `SSO_REDIRECT_URI` match the values above, and `SSO_CLIENT_ID`/`SSO_CLIENT_SECRET` are present. In the existing LOS HRMS client registration, inspect that the callback matches exactly and the existing designated test user already has HRMS access. Do not change registration, secrets, accounts or grants to force a pass.
2. Open an incognito browser, then `https://hrms-visual-identity.replit.app/api/auth/sso/start?returnTo=%2Fhrms%2Forganisation-chart`. Sign in on the normal LOS page using that authorised existing account. Do not paste credentials into chat or export cookies/tokens/HAR files. Normal login can update account profile, session and login-monitoring records under existing behaviour; no employee/organisation edits are part of this test.
3. Confirm return through the exact HRMS callback to `/hrms/organisation-chart` without `sso_error`. In the same browser, `/api/auth/me` must return 200 with the expected account and existing role/grants. Record only pass/fail and timestamp, not the response body. Before migration, a safe setup-pending chart response is acceptable for authentication testing, but is not chart release acceptance.
4. Using pre-existing designated roles, verify a viewer can view the available chart but `/api/hrms/organisation-chart/admin` returns 403; a real `super_admin` or `hr_super_admin` can access administration after storage is installed. Check no employee/payroll/contact fields appear in chart data. Do not submit mutations merely to test denial on production.
5. Use HRMS Sign out. Before beginning another sign-in, `/api/auth/me` must return 401. LOS-wide logout is not claimed: discovery currently provides no `end_session_endpoint`. If the HRMS tile exists in LOS, launch it and confirm it returns to the same authorised HRMS identity.

Record roles tested, timestamp, expected/actual route/status and logout outcome in private acceptance evidence. Missing credentials/access or failure to return a session leaves genuine live login BLOCKED/FAILED respectively; an anonymous redirect never substitutes for this check.

## 4. Production migration and recovery plan

Exact proposed migration: `lib/db/migrations/20261111_company_organisation_chart.sql`.

SHA-256: `bcadd209e3bb613a4434e7852531a4f3823220bd6234a500197a12890029fb12`.

Static review confirms four new tables and three explicit indexes, with foreign keys to existing employee/user/department/subdepartment keys. There is no employee/account/contract/payroll DML, legacy-table alteration, deletion or seed. Existing rows are preserved by design; old application code remains compatible with these additional tables. New foreign keys protect linked employee/account/department records from unsupported deletion; grants must be verified when migration and application roles differ. Operational success still depends on the actual target and approved release process.

The candidate lacks the four organisation tables, 32 earlier contract/recruitment tables, and the optional `hrms_training_record_prices` table. The optional training table is also absent in development and is not a chart dependency. Choose an organisation-only source patch against the verified deployed revision, or separately review/approve the broader coordinated release. Do not silently apply all workspace migrations or copy development data to production.

Operator procedure, **only after separate target/scope/migration approval**:

1. Reconfirm selected connection, cluster fingerprint, `public` schema, required base columns/primary keys, UUID generator and migration hash. Preserve current deployed artifact/revision. Refuse partial/unexpected chart storage. For existing tables, compare definitions instead of rerunning non-idempotent CREATE statements.
2. Take a full production backup using the established protected operator connection, retain UTC timestamp/checksum and backup location outside this repository. Use PostgreSQL 16-compatible `pg_dump --format=custom`, with credentials supplied through a protected service/passfile rather than command arguments. Restrict backup file permissions to 0600. Verify with `pg_restore --list`, then restore into a separate isolated recovery database and compare integrity before proceeding. Capture counts/fingerprints of protected employee/account/history/contract/payroll tables; arrange a consistent maintenance snapshot so ordinary concurrent business activity is not mistaken for migration damage.
3. For an external selected database, execute **only the approved SQL** as a single explicit transaction through the authorised operator workflow, with `ON_ERROR_STOP`, `search_path=public`, a short lock timeout and bounded statement timeout. Verify four tables, 19 validated constraints, valid indexes, application table privileges and audit sequence USAGE; compare protected data before commit. Any error means rollback, not schema push/reset/repair of real employee rows.
4. If the target is Replit-managed, its publishing workflow can generate and apply schema changes; inspect its exact SQL and approvals against the agreed scope instead of assuming it runs this migration file. External targets are not automatically migrated by Publish. Do not approve both mechanisms or include unrelated schema changes. The exact SQL/hash approval above covers the file only, not different platform-generated SQL. [Replit migration behaviour](https://docs.replit.com/features/data-and-storage/publish-database-changes).
5. Approve publication separately after migration validation, live login acceptance and HR acceptance. Check chart, employee reads, dashboard, representative payroll/contract/offer reads, and role restrictions without changing production business data. If publishing an intentionally empty staged chart, record that explicit product acceptance instead of claiming HR mapping complete.

Rollback: a failed migration transaction rolls back completely. After a successful migration but failed application rollout, redeploy the retained previous application revision and leave additive tables/audit data intact. Do not drop the new tables or restore an old full database as routine rollback; either would lose newer organisation or business activity. For an actual data incident, restore the verified backup into a separate recovery database, compare integrity and seek explicit recovery/cutover authorisation. For a Replit-managed target, inspect **Database → Production → Settings → Advanced → Point-in-time recovery** and available backup timestamps without changing settings or clicking Restore. Replit production restore replaces live data and is a separate approved incident operation. [Replit recovery](https://docs.replit.com/features/data-and-storage/data-recovery).

## 5. Relevant fresh test results

| Command / evidence | Status | Actual result |
| --- | --- | --- |
| `node scripts/org-chart.integration.mjs --browser --regression` | PASSED | Exit 0; 19 groups, 6,257 HTTP/semantic assertions, 53 Chromium assertions. Includes actual PDF/PNG downloads, reference geometry, synchronization, role security, both payroll regressions, existing route checks and synthetic restore/rollback. |
| `pnpm --filter @workspace/api-server test` with isolated child environment | PASSED | Exit 0; 44 tests, including LOS cryptographic/client/route tests. Configured/live DB, SSO/mail/sync variables removed; unusable loopback DB provided. |
| `node scripts/org-chart-release-check.mjs --check` | PASSED | Exit 0; read-only development/candidate metadata and mapping. It is an inspection success, not an overall release gate. |
| `node scripts/org-chart-auth-check.mjs` | BLOCKED overall | Exit 2; 12 public checks PASSED, genuine live session BLOCKED, global logout NOT RUN. |
| `node .local/org-chart-final/reconciliation.mjs` | PASSED | Exit 0; verifies development cluster then performs read-only employee/assignment comparison and private report generation. |
| `node .local/org-chart-resume/storage-check.mjs` | PASSED | Exit 0; fresh read-only check: 61 protected legacy fingerprints unchanged, 19 validated constraints, no invalid indexes, four tables' application privileges/audit sequence verified; earlier development backup readable, mode 0600. |
| `git diff --check` | PASSED | No whitespace errors. |
| Production migration, backup restore, publishing and live user exchange | NOT RUN / BLOCKED as above | No production operation executed or claimed. |

Private logs are in `.local/org-chart-final/`. Existing recent build and wider recruitment/domain regression passes remain in the resumption report; they were not unnecessarily repeated because application source did not change. No new unresolved automated failure was found.

## 6. Minimum actions from the owner

1. Complete the read-only Replit binding/source check and return only selected variable name, managed/external determination, deployment/revision, fingerprint and four table-presence results. If the actual target differs, have it re-inspected before migration approval.
2. Have HR approve R&D, the three ambiguous branches, identities/title differences and the intended initial structure/placements using the private queue. Production employee verification remains independent.
3. Perform the genuine LOS test above with existing authorised accounts; return only outcomes, roles and timestamp.
4. Approve the exact release scope and production migration/backup plan for the verified target, then separately authorise publication after validation. Until then the publishing decision remains **NOT READY TO PUBLISH**.
