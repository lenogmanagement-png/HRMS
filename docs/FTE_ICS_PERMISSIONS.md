# FTE & ICS Administration permissions

Apply `lib/db/migrations/20261216_fte_ics_permissions.sql` before deploying the API. It creates two tables and leaves existing profiles untouched. An absent grant denies access. The legacy module arrays and administrator exemptions have no effect on FTE & ICS.

Before releasing, run `node scripts/check-fte-ics-permissions.mjs` with the API database connection and role for each environment. This read-only check verifies the permission schema and required write privileges without reading payroll data. Publishing a web or API build does not install the SQL migration. If the permission form cannot load, it keeps both FTE checkboxes disabled until a successful response. Retry after correcting the database or API deployment.

In **Admin → Users**, open a profile or choose **New user**. Creating the pending profile uses the existing Lenog SSO defaults. The verified Lenog email identifies the profile at sign-in. Set the FTE & ICS module checkbox, optional View only and any workflow roles, then select **Save FTE & ICS permissions**. Saving with access unchecked clears all workflow assignments. A different super admin must manage an administrator's own grant. HOD assignments use active HRMS department IDs, independent of profile details. A stale revision is rejected.

## Sidebar and landing page

Users with an explicit View only or Edit grant see **FTE & ICS Administration** as a top-level group between HR Administration and Admin. Opening the group or choosing **Payroll Review & Approval** takes them to `/fte-ics`. The old `/hr-administration/fte-ics` link redirects to the same protected route. An FTE-only account can open the module without either legacy module. The landing page describes the roles and department returned by the authenticated session endpoint. The separate document processor still checks each document request.

## API boundary

The router runs after approved-account authentication. Only real super admins can read and write the profile settings at `/api/admin/users/:id/fte-ics`. The navigation lookup at `/api/auth/fte-ics-access` returns only the caller's mode. The landing page calls `/api/fte-ics/session`. The server rechecks access on every module request and blocks mutating methods for View only. Permission reads, changes, module openings and module denials are recorded in `fte_ics_audit`.

## SOP comparison

The primary reference is [Lenog FTE & ICS Payroll Document Review & Approval SOP Final](../tmp/ECSPayrollProcessTracking/Lenog_FTE_ICS_Payroll_Document_Review_Approval_SOP_Final.pdf), reviewed in place. The following rules apply to the server policy in `fteIcsPolicy.ts`.

| Page | Permission and workflow boundary |
| --- | --- |
| 1 | The initiator owns the draft. Submission requires validation and Prepared By confirmation for that version. The assigned HOD can forward or return only the relevant submission. A return requires comments. Corrections start a new draft and retain the previous version and reviewer unless a reassignment was separately authorized. |
| 2 | The monthly roster must match exactly. Distinct department PDFs need current HOD sign-offs before the named CEO can review them. Approval requires a signature on each version. A CEO rejection requires a reason and closes the batch. Restart carries the closed batch ID and month. |
| 3 | Each summary displays payroll month, department and total nett wages in RM. Keep individual salaries out of the summary. Place Prepared By, Reviewed By and Approved By at the bottom of each PDF with signer identities, dates and times. Verify signatures before building the trusted sign-off records. |
| 4 | View only blocks every workflow mutation. Submitted versions are frozen. Final downloads require archived approval. Email only sends notifications. The costing key is available for archived, signed members of a fully approved batch. |

## Document and key controls

Account administration, module grants and workflow roles are separate from document authority. A profile administrator can assign another account a role. A compromised administrator could therefore change workflow eligibility. Role checks alone cannot guarantee document confidentiality.

Use `authorizePayroll` for metadata and workflow decisions only. The [separate document processor](../artifacts/api-server/document-service/README.md) is the only component with a Vault integration. It authenticates a managed client directly and checks an independently maintained certificate enrollment against the current HRMS grant and the trusted workflow projection. The web application has no file delivery route or key-management role.

## Integration still required

The document processor has been exercised locally with synthetic files. Production requires separate hosting, PostgreSQL roles, Vault Transit, client certificates, independent enrollment and a managed client. The trusted workflow publisher, PDF signature verifier and HROC posting ledger are still absent. See [the security architecture plan](HROC_FTE_ICS_PAYROLL_IMPLEMENTATION_PLAN.md) for the stronger recipient-only alternative. This server-decryption design trusts the processor host.

Load and lock trusted assignments, versions and batch membership in the same transaction as a workflow authorization and audit entry. Scope queries before pagination or counts. Persist the returned decision, related version history, notifications and archive changes atomically. Validate source readability, fields, totals and duplicate submissions before marking a version validated. Require the linked restart path for a rejected month. Apply a unique constraint on the costing key when posting totals to prevent duplicate retries. Record actual access events without storing PDF contents, rejection text or keys in the audit log.
