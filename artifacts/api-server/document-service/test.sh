#!/usr/bin/env bash
# Only temporary local infrastructure. Requires vault, openssl, python3, node and PostgreSQL tools.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
if [[ ${1:-} == lab ]]; then
  for tool in pnpm initdb pg_ctl psql openssl pdftotext python3 node; do
    command -v "$tool" >/dev/null || { echo "Missing FTE test dependency: $tool" >&2; exit 72; }
  done
  if ! command -v vault >/dev/null; then
    # Replit home directories can be replaced between workspace machines.
    export PATH="$HOME/.cache/fte-tools:$PATH"
    if ! command -v vault >/dev/null; then
      bash document-service/install-test-vault.sh || exit 73
    fi
  fi
else
  pnpm run build:documents
fi
pnpm run build:workflow
base=$PWD
vaultPort=28435
workflowPort=29444
processorPort=29443
if [[ ${1:-} == lab ]]; then
  vaultPort=28436
  workflowPort=29445
fi
tmp=$(mktemp -d)
cd "$tmp"
cleanup() {
  if [[ -n ${adapter:-} ]]; then kill "$adapter" 2>/dev/null || true; fi
  if [[ -n ${processor:-} ]]; then kill "$processor" 2>/dev/null || true; fi
  if [[ -n ${vaultpid:-} ]]; then kill "$vaultpid" 2>/dev/null || true; fi
  pg_ctl -D "$tmp/pg" stop >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
unset PGHOSTADDR PGSERVICE PGDATABASE PGUSER PGPORT VAULT_NAMESPACE VAULT_SKIP_VERIFY
export PGHOST=$tmp PGDATABASE=postgres
initdb -A trust -D pg >/dev/null
pg_ctl -D pg -o "-k $tmp -h ''" -l pg.log start
psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE fte_processor LOGIN;
CREATE ROLE web_admin LOGIN;
CREATE TABLE users(id integer PRIMARY KEY,status text,role text);
CREATE TABLE hrms_departments(id integer PRIMARY KEY);
INSERT INTO users VALUES (1,'approved','super_admin'),(2,'approved','user'),(3,'approved','user'),(4,'approved','user'),(5,'approved','hr_super_admin'),(6,'approved','user');
INSERT INTO hrms_departments VALUES (1),(2);
SQL
psql -Xq -v ON_ERROR_STOP=1 -f "$base/../../lib/db/migrations/20261216_fte_ics_permissions.sql" -f "$base/../../lib/db/migrations/20261217_fte_ics_hod_departments.sql" -f "$base/document-service/install.sql"
export VAULT_ADDR=https://127.0.0.1:$vaultPort VAULT_CACERT=$tmp/vault-ca.pem
vault server -dev -dev-tls -dev-tls-cert-dir="$tmp" -dev-no-store-token -dev-listen-address=127.0.0.1:$vaultPort >vault.log 2>&1 &
vaultpid=$!
for i in {1..80}; do grep -q '^Root Token: ' vault.log && break; sleep .1; done
kill -0 "$vaultpid"
export VAULT_TOKEN
VAULT_TOKEN=$(awk '/^Root Token: /{print $3}' vault.log)
rm -f vault.log
vault secrets enable transit
vault write -f transit/keys/fte-ics >/dev/null
vault policy write processor "$base/document-service/vault-policy.hcl"
vault token create -policy=processor -no-default-policy -field=token >token
unset VAULT_TOKEN
openssl req -new -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 -addext "keyUsage=critical,keyCertSign,cRLSign" -subj /CN=TestCA -keyout ca.key -out ca.pem 2>/dev/null
for name in server 1 2 3 4 5 6 unknown; do
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$name" -keyout "$name.key" -out "$name.csr" 2>/dev/null
  echo 'extendedKeyUsage=clientAuth' >ext
  if [[ $name == server ]]; then printf 'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' >ext; fi
  openssl x509 -req -in "$name.csr" -CA ca.pem -CAkey ca.key -CAcreateserial -days 1 -extfile ext -out "$name.pem" 2>/dev/null
done
if [[ ${1:-} != lab ]]; then
env -i PATH="$PATH" APP_DATABASE_URL="postgresql://fte_processor@localhost/postgres?host=$tmp" \
 FTE_PORT=$processorPort FTE_VAULT_ORIGIN="$VAULT_ADDR" FTE_VAULT_CA="$VAULT_CACERT" FTE_VAULT_TOKEN_FILE="$tmp/token" \
 FTE_CLIENT_CA=ca.pem FTE_TLS_CERT=server.pem FTE_TLS_KEY=server.key FTE_ENROLLMENTS=enrollments.json \
 node "$base/dist-documents/processor.cjs" &
processor=$!
sleep 1
kill -0 "$processor"
if [[ ${1:-} != workflow ]]; then python3 "$base/document-service/integration.py"; exit; fi
kill "$processor"
wait "$processor" || true
fi
psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE fte_workflow LOGIN;
CREATE TABLE fte_disposable_test(id integer);
ALTER TABLE users ADD email text; UPDATE users SET email='test'||id||'@example.invalid';
ALTER TABLE users ADD first_name text DEFAULT 'Test', ADD last_name text;
UPDATE users SET last_name='Signer '||id;
ALTER TABLE hrms_departments ADD name text, ADD active integer DEFAULT 1;
UPDATE hrms_departments SET name=CASE WHEN id=1 THEN 'Finance' ELSE 'Sales' END;
CREATE TABLE sessions(user_id integer,token text,expires_at timestamptz,last_active_at timestamptz);
INSERT INTO sessions SELECT id,'session'||id,now()+interval '1 hour',now() FROM users;
SQL
psql -Xq -v ON_ERROR_STOP=1 -f "$base/document-service/workflow.sql"
(cd "$base"; node -e 'let p=new(require("jspdf").jsPDF)();p.text(["Department: Finance","Payroll Month: November 2026","Total Nett Wages (RM): 1,234.56"],10,10);p.save(process.argv[1])' "$tmp/sample.pdf")
env -i PATH="$PATH" APP_DATABASE_URL="postgresql://fte_workflow@localhost/postgres?host=$tmp" \
 FTE_TEST_CLUSTER=disposable FTE_PORT=$workflowPort FTE_WORKSPACE_ORIGIN=https://127.0.0.1:$workflowPort FTE_VAULT_ORIGIN="$VAULT_ADDR" FTE_VAULT_CA="$VAULT_CACERT" FTE_VAULT_TOKEN_FILE="$tmp/token" \
 FTE_CLIENT_CA=ca.pem FTE_TLS_CERT=server.pem FTE_TLS_KEY=server.key FTE_ENROLLMENTS=enrollments.json \
 node "$base/dist-documents/workflow.cjs" &
processor=$!
sleep 1
kill -0 "$processor"
if [[ ${1:-} == lab ]]; then
  python3 "$base/document-service/lab.py" &
  adapter=$!
  # A dead processor must not leave a static HTML server pretending to be healthy.
  wait -n "$adapter" "$processor" "$vaultpid" || true
  echo "FTE test component stopped" >&2
  exit 74
else
  python3 "$base/document-service/workflow-test.py"
fi
