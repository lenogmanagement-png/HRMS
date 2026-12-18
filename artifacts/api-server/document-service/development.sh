#!/usr/bin/env bash
# Dedicated synthetic workspace. Never inherit a database URL, mail settings or Vault identity.
set -euo pipefail
umask 077
if [[ ${1:-} != --clean ]]; then
  exec env -i HOME="$HOME" PATH="$PATH" bash "$0" --clean
fi
cd "$(dirname "$0")/.."
base=$PWD
export PATH="$HOME/.cache/fte-tools:$PATH"
for tool in pnpm initdb pg_ctl psql openssl pdftotext python3 node flock; do
  command -v "$tool" >/dev/null || { echo "Missing FTE test dependency: $tool" >&2; exit 72; }
done
command -v vault >/dev/null || bash document-service/install-test-vault.sh || exit 73
pnpm run build:workflow
state=$(realpath -m "$base/../../.local/fte-synthetic")
keys="$HOME/.local/share/lenog-fte-test-vault"
mkdir -p "$state" "$keys"
chmod 700 "$state" "$keys"
cd "$state"
exec 9>service.lock
flock -w 12 9 || exit 74
# Bind each fresh runner home to its own persistent synthetic cluster.
# Never initialize a replacement key against an existing document store.
if [[ -f "$keys/cluster-id" || ! -f "$keys/bootstrap.json" ]]; then
  if [[ ! -f "$keys/cluster-id" ]]; then
    [[ ! -e "$keys/storage" ]] || exit 77
    openssl rand -hex 12 > "$keys/cluster-id.new"
    mv "$keys/cluster-id.new" "$keys/cluster-id"
  fi
  id=$(cat "$keys/cluster-id")
  [[ $id =~ ^[0-9a-f]{24}$ ]] || exit 77
  state="$state/$id"
  mkdir -p "$state"
  cd "$state"
fi
if [[ -e vault-ready && ( ! -s "$keys/bootstrap.json" || ! -d "$keys/storage" ) ]]; then
  echo "FTE synthetic Vault bootstrap or storage missing for this database" >&2
  exit 77
fi
export PGHOST="$state" PGDATABASE=postgres
export VAULT_ADDR=https://127.0.0.1:28436 VAULT_CACERT="$keys/ca.pem"
cleanup() {
  trap - EXIT
  for pid in ${adapter:-} ${processor:-} ${vaultpid:-}; do kill "$pid" 2>/dev/null || true; done
  if [[ ${started:-} == yes ]]; then pg_ctl -D pg -m fast stop >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT
trap "exit 0" TERM INT HUP
if [[ ! -f pg/PG_VERSION ]]; then
  initdb -A trust -D pg >/dev/null
fi
# A daemon surviving a web restart must never inherit the supervisor lock.
if ! pg_ctl -D pg status >/dev/null 2>&1; then
  pg_ctl -D pg -o "-k $state -h ''" -l pg.log start 9>&-
fi
started=yes
[[ $(psql -XAtqc 'SHOW data_directory') == "$state/pg" ]] || exit 75
if [[ -e schema-ready ]]; then
  [[ $(psql -XAtqc "SELECT inet_server_addr() IS NULL AND to_regclass('public.fte_disposable_test') IS NOT NULL") == t ]] || exit 75
else
  psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE fte_processor LOGIN;
CREATE ROLE fte_workflow LOGIN;
CREATE ROLE web_admin LOGIN;
CREATE TABLE users(id integer PRIMARY KEY,status text,role text,first_name text,last_name text,email text);
INSERT INTO users SELECT id,'approved',CASE WHEN id=1 THEN 'super_admin' ELSE 'user' END,'Test',
CASE id WHEN 2 THEN 'Initiator' WHEN 3 THEN 'Reviewer' WHEN 4 THEN 'CEO' ELSE 'Alternate' END,
'test'||id||'@example.invalid' FROM generate_series(1,8) id;
CREATE TABLE hrms_departments(id integer PRIMARY KEY,name text,active integer DEFAULT 1);
INSERT INTO hrms_departments(id,name) VALUES (1,'Finance'),(2,'Sales'),(3,'Operations'),(4,'Engineering');
CREATE TABLE sessions(user_id integer PRIMARY KEY,token text,expires_at timestamptz,last_active_at timestamptz);
INSERT INTO sessions SELECT id,'session'||id,now()+interval '1 hour',now() FROM users;
CREATE TABLE fte_disposable_test(id integer);
SQL
  psql -Xq -v ON_ERROR_STOP=1 -f "$base/../../lib/db/migrations/20261216_fte_ics_permissions.sql" -f "$base/../../lib/db/migrations/20261217_fte_ics_hod_departments.sql" -f "$base/document-service/install.sql"
  psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO fte_ics_permissions(user_id,access_mode,initiator,hod,ceo,department_id)
VALUES(2,'edit',true,false,false,NULL),(3,'edit',false,true,false,1),
(4,'edit',false,false,true,NULL),(6,'edit',false,true,false,2),
(7,'edit',true,false,false,NULL),(8,'edit',false,true,false,1);
INSERT INTO fte_ics_hod_departments VALUES (3,3),(3,4);
SQL
  touch schema-ready
fi
psql -Xq -v ON_ERROR_STOP=1 -c "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS position text DEFAULT 'Test Payroll Officer'"
psql -Xq -v ON_ERROR_STOP=1 -f "$base/document-service/workflow.sql"
# Additional synthetic signers allow routing choices without changing any existing grant.
psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
INSERT INTO users VALUES (9,'approved','user','Test','Finance HOD','test9@example.invalid'),
 (10,'approved','user','Test','Deputy CEO','test10@example.invalid') ON CONFLICT DO NOTHING;
INSERT INTO sessions SELECT id,'session'||id,now()+interval '1 hour',now() FROM users WHERE id IN (9,10) ON CONFLICT DO NOTHING;
INSERT INTO fte_ics_permissions(user_id,access_mode,initiator,hod,ceo,department_id)
VALUES(9,'edit',false,true,false,1),(10,'edit',false,false,true,NULL) ON CONFLICT DO NOTHING;
COMMIT;
SQL
# Issue independent test-only TLS identities on every start. The Transit key persists.
(
 cd "$keys"
 openssl req -new -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 -addext "keyUsage=critical,keyCertSign,cRLSign" -subj /CN=PayrollTestCA -keyout ca.key -out ca.pem 2>/dev/null
 for name in server 1 2 3 4 6 7 8 9 10; do
   openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$name" -keyout "$name.key" -out "$name.csr" 2>/dev/null
   echo 'extendedKeyUsage=clientAuth' >ext
   if [[ $name == server ]]; then printf 'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' >ext; fi
   openssl x509 -req -in "$name.csr" -CA ca.pem -CAkey ca.key -CAcreateserial -days 1 -extfile ext -out "$name.pem" 2>/dev/null
 done
 cat >vault.hcl <<CONFIG
disable_mlock = true
storage "file" { path = "$keys/storage" }
listener "tcp" {
  address = "127.0.0.1:28436"
  tls_cert_file = "$keys/server.pem"
  tls_key_file = "$keys/server.key"
}
api_addr = "$VAULT_ADDR"
CONFIG
)
vault server -config="$keys/vault.hcl" >"$keys/service.log" 2>&1 &
vaultpid=$!
for i in {1..80}; do
  status=0
  vault status >/dev/null 2>&1 || status=$?
  [[ $status == 2 ]] && break
  sleep .1
done
kill -0 "$vaultpid" || exit 76
if [[ ! -e "$keys/bootstrap.json" ]]; then
  [[ ! -e vault-ready ]] || exit 77
  vault operator init -key-shares=1 -key-threshold=1 -format=json >"$keys/bootstrap.new" || exit 76
  mv "$keys/bootstrap.new" "$keys/bootstrap.json"
fi
python3 - "$keys" <<'PY'
import json,sys,ssl,http.client
from pathlib import Path
root=Path(sys.argv[1])
secret=json.loads((root/"bootstrap.json").read_text())
conn=http.client.HTTPSConnection("127.0.0.1",28436,context=ssl.create_default_context(cafile=str(root/"ca.pem")),timeout=5)
conn.request("POST","/v1/sys/unseal",json.dumps({"key":secret["unseal_keys_b64"][0]}))
r=conn.getresponse()
if r.status!=200 or json.loads(r.read())["sealed"]:sys.exit(76)
PY
export VAULT_TOKEN=$(python3 -c 'import sys,json;print(json.load(open(sys.argv[1]))["root_token"])' "$keys/bootstrap.json")
if [[ ! -e vault-ready ]]; then
  vault secrets enable transit || exit 76
  vault write -f transit/keys/fte-ics >/dev/null || exit 76
  touch vault-ready
fi
vault policy write processor "$base/document-service/vault-policy.hcl" || exit 76
vault token create -policy=processor -no-default-policy -ttl=24h -field=token >"$keys/token" || exit 76
unset VAULT_TOKEN
cd "$keys"
bash "$base/document-service/install-ocr.sh" || exit 78
env -i FTE_OCR_SCRIPT="$base/document-service/ocr.py" FTE_OCR_DIR="$HOME/.local/share/fte-ocr" PATH="$PATH" APP_DATABASE_URL="postgresql://fte_workflow@localhost/postgres?host=$state" \
 FTE_TEST_CLUSTER=disposable FTE_PORT=29445 FTE_WORKSPACE_ORIGIN=https://127.0.0.1:29445 FTE_VAULT_ORIGIN="$VAULT_ADDR" FTE_VAULT_CA="$VAULT_CACERT" FTE_VAULT_TOKEN_FILE="$keys/token" \
 FTE_CLIENT_CA=ca.pem FTE_TLS_CERT=server.pem FTE_TLS_KEY=server.key FTE_ENROLLMENTS=enrollments.json \
 node "$base/dist-documents/workflow.cjs" &
processor=$!
sleep 1
kill -0 "$processor" || exit 79
python3 -B "$base/document-service/lab.py" &
adapter=$!
rc=0
wait -n "$adapter" "$processor" "$vaultpid" || rc=$?
if ((rc>=80 && rc<=89)); then exit "$rc"; fi
exit 74
