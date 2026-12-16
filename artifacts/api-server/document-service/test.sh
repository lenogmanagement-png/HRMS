#!/usr/bin/env bash
# Only temporary local infrastructure. Requires vault, openssl, python3, node and PostgreSQL tools.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
pnpm run build:documents
base=$PWD
tmp=$(mktemp -d)
cd "$tmp"
cleanup() {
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
psql -Xq -v ON_ERROR_STOP=1 -f "$base/../../lib/db/migrations/20261216_fte_ics_permissions.sql" -f "$base/document-service/install.sql"
export VAULT_ADDR=https://127.0.0.1:28435 VAULT_CACERT=$tmp/vault-ca.pem
vault server -dev -dev-tls -dev-tls-cert-dir="$tmp" -dev-no-store-token -dev-listen-address=127.0.0.1:28435 >vault.log 2>&1 &
vaultpid=$!
for i in {1..80}; do grep -q '^Root Token: ' vault.log && break; sleep .1; done
kill -0 "$vaultpid"
export VAULT_TOKEN
VAULT_TOKEN=$(awk '/^Root Token: /{print $3}' vault.log)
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
env -i PATH="$PATH" APP_DATABASE_URL="postgresql://fte_processor@localhost/postgres?host=$tmp" \
 FTE_PORT=29443 FTE_VAULT_ORIGIN="$VAULT_ADDR" FTE_VAULT_CA="$VAULT_CACERT" FTE_VAULT_TOKEN_FILE="$tmp/token" \
 FTE_CLIENT_CA=ca.pem FTE_TLS_CERT=server.pem FTE_TLS_KEY=server.key FTE_ENROLLMENTS=enrollments.json \
 node "$base/dist-documents/processor.cjs" &
processor=$!
sleep 1
kill -0 "$processor"
python3 "$base/document-service/integration.py"
