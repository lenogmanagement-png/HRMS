# Lenog payroll publishing checklist

## 1. Confirm the target before changing credentials

The public app at https://hrms-visual-identity.replit.app/ serves the FTE sidebar, lock and launch client. Anonymous /api/healthz returned 200. Anonymous /api/fte-ics/session and /api/fte-ics/launch returned 401. Global authentication runs before route matching. This cannot identify the private service, release or selected database.

* The Replit project owner should open Publishing, select the successful deployment and record its ID, source revision, domain and rollback revision. Check Adjust settings → Production app secrets. Review names privately. Do not export connection strings. The checked source selects APP_DATABASE_URL first, then DATABASE_URL. LIVE_DATABASE_URL is never selected automatically.
* Rotate the previously exposed owner credential in Neon and update all consumers through their secret stores. Coordinate this with the DBA to avoid downtime. Verify old credentials no longer work and review provider logs. Keep owner credentials out of both runtime environments.
* Compare the selected endpoint, provider project, branch and database with the intended Neon target. In the selected database console run this read-only query. The previously inspected candidate produced f43c298b87f173d88c8abac2. Clones may preserve identifiers. Check the provider branch too.

```sql
SELECT left(encode(sha256(convert_to(json_build_array(system_identifier::text,
 current_database(),to_regclass('public.fte_ics_launch')::oid)::text,'UTF8')),'hex'),24)
 AS fingerprint FROM pg_control_system();
```

If access is denied, have the DBA confirm the provider mapping privately. Do not elevate the application. If the database differs, stop and inspect its schema before any migration. Never repoint HRMS just to match the candidate.

## 2. Prepare an isolated release

* Review the release diff against the published revision. Exclude unrelated changes and preserve the previous deployment. Test the restricted HRMS login in staging first. Grant fte_launcher membership alongside existing narrow public HRMS rights. Check that startup jobs, sessions and unrelated modules still work. No broad data grants, schema ownership, role administration or FTE private access. Use the actual published database and verified TLS. Keep fte_owner and legacy fte_processor disabled.
* Set FTE_LOG_PREFLIGHT=true temporarily in Replit production settings on the reviewed locked build. Leave FTE_SECURITY_VERIFIED unset. Publish only the approved source. In Publishing logs find “FTE payroll preflight”. Expect catalogRead, storage, launch, reviews, permissions, assignments, audit and insert_digest true. Expect synthetic, exposed, reads_launch and approvalActive false while locked. Check source and fingerprint. If unavailable, verify with the DBA. Turn off the diagnostic once verified. These checks do not grant access or establish independent approval.
* The Replit API build serves /api on 8080. The static web build serves /. Leave this routing intact. The workflow is a separate build. Do not put its secrets on Replit.

## 3. Provision the document host

Use an approved separate Linux VM or equivalent private workload with its own operators and restricted egress. No additional object store is required. The existing encrypted document store uses PostgreSQL. The payroll tables also hold structured payroll data. Review who can read it, provider encryption, backups, data residency, retention and recovery. Plaintext must stay off proxy logs and persistent temporary storage.

| Where | Configuration | Verification |
|---|---|---|
| DBA and host secret store | Enable dedicated fte_workflow login only for this host with its own APP_DATABASE_URL, verified TLS and network restrictions. | Workflow startup checks current role and write restrictions. Check that the HRMS role cannot read private objects. |
| DNS and network | Dedicated DNS name outside the HRMS cookie domain. Forward TCP 443 to the workflow listener with TLS passthrough. Use FTE_BIND on a protected interface and FTE_PORT=9444 or forward locally to loopback. | Managed clients reach the certificate-authenticated host. Unenrolled clients cannot retrieve documents. |
| Host certificate mounts | FTE_TLS_CERT, FTE_TLS_KEY, FTE_CLIENT_CA and FTE_ENROLLMENTS are restricted file paths. Independent CA staff bind one SHA-256 client fingerprint to each user and role. Restrict HOD scope to approved department IDs. | Test wrong certificate, revoked enrollment, wrong department and permission removal. |
| Separate Vault security environment | Use Vault Transit mounted at transit with a non-exportable, non-derived key fte-ics. Assign the repository vault-policy.hcl to the workflow workload only. Use Vault Agent auto-auth and a rotating file sink. Supply FTE_VAULT_ORIGIN, FTE_VAULT_CA and FTE_VAULT_TOKEN_FILE on the host. | Confirm encrypt/decrypt round trip and audit events, deny web identity, test key rotation and restore. The client expects /v1/transit without a namespace header. |
| Host runtime | Build with pnpm --filter @workspace/api-server run build:workflow. Deploy dist-documents/workflow.cjs and its adjacent workspace folder with Node 24, locked jsPDF, Poppler, Python and OCR dependencies per document-service/README.md. Set FTE_OCR_SCRIPT and FTE_OCR_DIR. Start node dist-documents/workflow.cjs under a dedicated service account after approval. | Verify test PDFs, OCR, controlled stamps, signer identities, original file hash and archived downloads. |
| Existing database only | Stop the previous service. Apply [pause-email.sql](../artifacts/api-server/document-service/pause-email.sql) as the private schema owner after confirming the deployment target. No mail credentials are required. | Verify the queue_notice trigger is absent, in-app notices work and no mail is queued. |
| Both production services | Set FTE_MODULE_ORIGIN to the confirmed HRMS HTTPS origin and FTE_WORKSPACE_ORIGIN to the dedicated HTTPS origin, with no paths or trailing slashes. Set FTE_RELEASE_SHA256 to the reviewed manifest digest. | Verify the same origins and digest on both hosts. The authenticated browser carries a one-use handoff. No shared payroll decryption key belongs on HRMS. |

## 4. Approval and verification

Use the [release report](FTE_PRODUCTION_RELEASE.md) for review evidence and the parameterized approval statement. Require a named independent Lenog security reviewer, signed evidence and expiry. The database records a reference to the evidence. The code does not validate a signature on the external report. Verify the actual deployed artifacts against the manifest independently.

Use staging evidence for an independent decision on a restricted dummy-only production verification window. After approval, set FTE_SECURITY_VERIFIED=true on both services. Keep certificate enrollments restricted to test users and prevent dummy costing from posting to real reports. Use a managed client to check /workspace/healthz, then sign in through FTE & ICS Administration → Payroll Review & Approval. Inspect the authenticated session result for workspaceReady. Never share cookies, launch fragments or tokens.

Test dummy PDF text and scans, manual correction, return and linked resubmission, multi-department permissions, CEO rejection and replacement, per-PDF signing and archive, in-system notices, audit export, revocation and restore. Reconcile resulting costing before release. Review signing attestations against Lenog SOP. Obtain final acceptance before real enrollments. On failure stop the isolated workflow, revoke the review and unset the launch origin. Preserve all history and key versions.
