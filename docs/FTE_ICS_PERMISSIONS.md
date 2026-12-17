# FTE & ICS Administration permissions

Apply `lib/db/migrations/20261216_fte_ics_permissions.sql` then `lib/db/migrations/20261217_fte_ics_hod_departments.sql` before deploying the API and editor together. The second migration copies each HOD’s existing department into the assignment table. The original column mirrors one selection for legacy readers. The trigger protects multi-department grants from accidental replacement by older editors. An absent grant denies access. The legacy module arrays and administrator exemptions have no effect on FTE & ICS.

Before releasing, run `node scripts/check-fte-ics-permissions.mjs` with the API database connection and role for each environment. This read-only check verifies the permission schema and required write privileges without reading payroll data. Publishing a web or API build does not install the SQL migration. If the permission form cannot load, it keeps both FTE checkboxes disabled until a successful response. Retry after correcting the database or API deployment.

In **Admin → Users**, open a profile or choose **New user**. Creating the pending profile uses the existing Lenog SSO defaults. The verified Lenog email identifies the profile at sign-in. Set the FTE & ICS module checkbox, optional View only and any workflow roles, then select **Save FTE & ICS permissions**. Saving with access unchecked clears all workflow assignments. A different super admin must manage an administrator's own grant. For HOD Reviewer, search and check one or more active HRMS departments. Remove individual selections using the × buttons. Save and reopen the workspace after a permission change. Each submission still has one named reviewer. The secure inbox lists pending reviews across all months. Open PDF selects the submission month and opens the department summary. The monthly records below retain earlier reviews. Both the inbox and documents require a current assignment, the named reviewer and an independently enrolled HOD certificate. For enrollment with live routing, Admin → Users is the only department list. Existing fixed certificate limits remain in force until independent security staff explicitly change enrollment. Update the private views using the document service instructions before deploying the processors. Run `bash scripts/test-fte-hod.sh` for a disposable browser and database test. A stale revision is rejected.

## Sidebar and landing page

Users with an explicit View only or Edit grant see **FTE & ICS Administration** as a top-level group between HR Administration and Admin. Opening the group or choosing **Payroll Review & Approval** takes them to `/fte-ics`. The old `/hr-administration/fte-ics` link redirects to the same protected route. An FTE-only account can open the module without either legacy module. The module opens the dashboard on the certificate-bound workspace origin. In an embedded browser use the secure dashboard link to open a top-level window. The separate document processor still checks each document request.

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

The [secure workspace](../artifacts/api-server/document-service/README.md) executes the shared server policy in a transaction. Its service account alone processes managed files. The HRMS application issues a one-use handoff and has no document delivery route. A user with module access and no workflow role can open the landing page only.

## Monthly workflow

The initiating account owns the month and confirms its active department list and designated CEO before creating the first draft. Check this list carefully. It stays fixed across linked replacements. The service resolves a sole eligible HOD automatically. When multiple reviewers qualify, select one for the department. An initiator can change the assigned reviewer in a draft, including a new version following a return. A retired or unavailable signer on an already frozen submission requires operator review.

Import one FTE and internal contract staff summary per department. Select a payroll month and department for routing. The importer reads a searchable PDF and suggests labelled department, payroll month and nett wages. Export a searchable file if no text is readable. Open the original and check all three values. Correct extraction errors and record a verification note for missing, changed or inconsistent values. Replace a report belonging to another department or month. Confirm details before signing. Submission freezes the version. The HOD must preview the summary before forwarding. The CEO receives the complete batch only after every required HOD review. Open each summary and electronically confirm it separately before final approval.

Signatures record authenticated confirmations, user IDs, names and UTC times. They carry no external PDF signing certificate. A closed rejection requires a linked replacement and contributes nothing to costing. The HROC feed is the approved-only SQL view `fte_private.hroc_monthly_costing`, backed by one ledger row per department and month. No external costing destination is configured. The notifications inbox is inside the workspace. A transactional outbox delivers event-only email when the dedicated SMTP account is configured. In the development workspace all messages go to a local test transport.

Use synthetic records only until the deployment checks and independent security review are complete.
