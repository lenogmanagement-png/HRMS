# FTE & ICS confidential document processor

**Deployment status** — Separate backend, tested locally with synthetic input. The HRMS web server does not start it. No production service, clients, workflow publisher, certificates or Vault policies have been provisioned by this code change.

## Trust boundaries

| Principal | Authorized scope |
| --- | --- |
| HRMS administrators | Manage account status and application grants. No storage, enrollment, client certificate issuance or Vault access. |
| Independent security team | Verify identity, enroll device certificates and approve a specific workflow role per certificate. Revoke an enrollment by removing its fingerprint. |
| Trusted payroll workflow publisher | Maintain only the routing and sign-off projections in the private database schema. Verify sign-offs and assign the actual recipient IDs. |
| Processor | Read current approved-account eligibility, routing and encrypted objects. Insert immutable objects and audit events. Wrap and unwrap data keys through Vault. |
| Vault operators | Manage the non-exportable Transit key and machine identity policy. Retain old key versions while files or backups depend on them. |
| Managed client | Prove possession of the enrolled certificate key over direct TLS. Receive only authorized document bytes. |

The processor intersects the certificate scope with the current FTE grant. No check treats an administrative title as a document role. A person with administrative duties would need an independently enrolled certificate, live workflow grant and matching record assignment to read a document. Avoid issuing administrative accounts recipient certificates. An HRMS administrator can change a grant or revoke access. They cannot provision a recipient using the HRMS API.

## Provisioning

1. Apply the existing permission migration. Create a dedicated PostgreSQL login named `fte_processor` with no memberships, schema ownership, superuser, database creation, replication or role administration rights. Use a different trusted owner to run [install.sql](install.sql) once. It needs read access to the required columns of `public.users` and `public.fte_ics_permissions`. Verify the web login cannot use `fte_private`, assume the processor role, own its objects or replace its views. Do not run HRMS as the database owner. Use an authenticated private socket or TLS with full server verification.
2. The separate workflow writer publishes UUID-indexed state to `summaries` and `batches` according to [the strict schemas](../src/documents/access.ts). A draft must exist before upload. The publisher reserves separate immutable UUIDs for the source and summary. Maintain one canonical version in a batch per expected department. Publish sign-offs and approved archive timestamps only after validating actual signatures on that version. No totals, names, files or personal salary data belong in these projections. The test fixture shows the format. There is no public endpoint for supplying these assignments.
3. In a dedicated, durable Vault environment enable Transit at `transit`, provision a non-exportable AES-256-GCM96 key named `fte-ics` with plaintext backup disabled and use [vault-policy.hcl](vault-policy.hcl) for the processor alone. The policy assumes the key already exists. Use short-lived workload identity through a Vault Agent token sink in a private memory-backed mount. Enable Vault audit logging, rotation and recovery. Restrict network access to the processor. See the [Vault Transit API](https://developer.hashicorp.com/vault/api-docs/secret/transit).
4. Build with `pnpm --filter @workspace/api-server run build:documents`. Deploy only `dist-documents/processor.cjs` under a separate OS and deployment identity. Keep general HRMS operators out of this environment, the client distribution channel and the key service. Launch with Node 24. Use TLS passthrough with no proxy termination, request body logs, tracing payloads, crash dumps or disk buffering. Disable swap or encrypt it. Restrict inbound connections to managed devices.
5. Mount the following values in the isolated workload. Supply credentials via the infrastructure secret manager. Never put key material or tokens in repository files or web app configuration.

| Setting | Meaning |
| --- | --- |
| `APP_DATABASE_URL` | Processor-only PostgreSQL connection |
| `FTE_TLS_KEY`, `FTE_TLS_CERT`, `FTE_CLIENT_CA` | Paths to server TLS credentials and dedicated client CA |
| `FTE_VAULT_ORIGIN`, `FTE_VAULT_CA`, `FTE_VAULT_TOKEN_FILE` | HTTPS origin without trailing slash, trusted CA file and rotating token sink path |
| `FTE_ENROLLMENTS` | Read-only, independently controlled JSON map of uppercase colon-separated SHA-256 leaf certificate fingerprints to enrollment records |
| `FTE_BIND`, `FTE_PORT` | Defaults to loopback on port 9443 |

Enrollment records contain `actorId` and `scope`. An example is `{"actorId":42,"scope":{"role":"hod","departmentId":7}}`. Other roles are `initiator` and `ceo`, without department fields. This registry contains no private keys. Use hardware-backed client keys, short certificate lifetimes and immediate fingerprint removal on reassignment or device loss. Replace the registry atomically. Do not reuse user IDs.

## Transfer protocol

A separately managed client connects with TLS 1.3 and a client certificate. The service rejects browser-originated requests, URL query parameters, GET links and cookie-only authentication. It sends no CORS grants. The web app never receives the file.

1. POST JSON to `/v1/tickets` with `summaryId` (UUID), `version` (positive integer), `kind` (`source` or `summary`) and `action` (`upload`, `preview` or `download`). An authorized request returns a 256-bit token valid for 30 seconds. Use the same processor instance for both calls. Tickets reside only in process memory as hashes.
2. POST to `/v1/transfer` with the same certificate and an `Authorization: Bearer <token>` header. An upload uses an uncompressed `application/pdf` body up to 16 MiB. Preview and download use an empty body. Each ticket is consumed once and bound to the grant revision, document version, workflow state, action and device. Permission and assignment checks run again before decryption and release. Denials return 403. Invalid storage, authentication tag or Vault failures return no document.
3. Initiators can upload their own drafts. Assigned HODs can preview their department after submission. The assigned CEO sees summary PDFs in a complete batch. Source files are preview-only for the initiator and assigned HOD. Downloads require an approved archived summary. A preview delivers actual bytes, so a compromised viewer could save them. Use a sandboxed viewer and managed export controls. File marker validation is not malware scanning or PDF signature validation.

## Encryption and audit

The processor encrypts in memory using a new 32-byte data key, 12-byte random nonce and 16-byte GCM tag per file. Authenticated data binds the file ID, summary, version, month, department, initiator and file type. PostgreSQL `fte_private.objects` contains ciphertext, tag, nonce and an encrypted data key. The wrapping key stays in Vault. The service verifies the GCM tag before delivery, disables caching and clears working buffers where possible. Runtime memory and internal copies cannot be guaranteed erased.

`fte_private.audit` records uploads, previews, downloads, denials, transfer errors, TLS failures and published sign-offs. A preview event means authorized delivery was initiated, not proof that a human read it. Failed handshakes may have no user identity. `public.fte_ics_audit` records profile permission reads, changes and module activity. No HRMS document metadata browser exists. Optional support access through `fte_private.inspect_metadata` returns only kind and time and logs the database login. Grant only that function and schema usage to individually authenticated operators if needed.

Forward audit logs off-host to append-only storage. Enable independent database auditing of privileged reads and rollbacks, infrastructure auditing of enrollment/config changes and Vault audit devices. SQL triggers cannot see DBA reads or prevent a privileged rollback. If the database is unavailable, delivery fails closed and the processor emits a generic audit failure. Application-level denial logging alone cannot guarantee a complete infrastructure audit.

A compromised processor host can capture plaintext, keys and client traffic. An operator controlling Vault policy plus ciphertext can recover files. Database owners can tamper with routing and grants. Enrollment and CA administrators acting together could impersonate recipients. Authorized recipients may retain exports. Split those privileges, protect backups, and review the threat model before accepting live data.

## Verification

Run `bash document-service/test.sh` from the API package in a disposable non-root environment with Node, pnpm, Python 3, OpenSSL, PostgreSQL tools and the Vault CLI on PATH. The script creates a private temporary cluster, temporary CA and TLS-enabled Vault dev server. It uses synthetic PDF-shaped bytes and workflow fixtures. It checks admin denial, replay, expiration, role and department scope, credential loss, tampering and audit records. Dev mode is exclusively for testing.
