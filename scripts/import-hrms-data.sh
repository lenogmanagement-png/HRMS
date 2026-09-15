#!/usr/bin/env bash
# Import HRMS data exported from the Operation Department system (ODOS).
#
#   scripts/import-hrms-data.sh <dump file> [--replace]
#
# The dump is made on the ODOS side with the command in README.md. It carries
# personal data (NRIC numbers, salaries): never commit it, and delete it once
# the import is verified.
#
# Refuses to run if the target tables already hold rows, unless --replace is
# given, which DROPS and recreates the imported tables in THIS project's
# database only.
set -euo pipefail

DUMP="${1:-}"
MODE="${2:-}"
if [ -z "$DUMP" ] || [ ! -f "$DUMP" ]; then
  echo "usage: scripts/import-hrms-data.sh <dump file> [--replace]" >&2
  exit 1
fi
URL="${APP_DATABASE_URL:-${DATABASE_URL:-}}"
if [ -z "$URL" ]; then
  echo "No database: set DATABASE_URL (Replit sets it when you add a database)." >&2
  exit 1
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
TABLES="$HERE/hrms-tables.txt"

has_rows=0
while read -r t; do
  [ -z "$t" ] && continue
  exists=$(psql "$URL" -Atc "select to_regclass('public.$t') is not null")
  if [ "$exists" = "t" ]; then
    n=$(psql "$URL" -Atc "select count(*) from public.\"$t\"")
    if [ "$n" != "0" ]; then echo "  $t already has $n rows"; has_rows=1; fi
  fi
done < "$TABLES"

if [ "$has_rows" = "1" ] && [ "$MODE" != "--replace" ]; then
  echo "Refusing to import: tables above already contain data. Re-run with --replace to overwrite them." >&2
  exit 1
fi

echo "Restoring $DUMP ..."
if [ "$MODE" = "--replace" ]; then
  pg_restore --no-owner --no-acl --clean --if-exists --exit-on-error -d "$URL" "$DUMP"
else
  # Tables created earlier by a schema push (but still empty) would clash
  # with the dump's own CREATE TABLEs, so drop only empty ones first.
  while read -r t; do
    [ -z "$t" ] && continue
    psql "$URL" -Atqc "drop table if exists public.\"$t\" cascade" >/dev/null
  done < "$TABLES"
  pg_restore --no-owner --no-acl --exit-on-error -d "$URL" "$DUMP"
fi

echo "Adding any tables/columns the code has that the dump lacks ..."
(cd "$HERE/.." && pnpm --filter @workspace/db run push)

# HRMS has one module and three roles. ODOS's HSE and DC super admins become
# plain users, and grants for modules that don't exist here are dropped. NULL
# module_access (never managed = full access) is left NULL on purpose.
if [ "$(psql "$URL" -Atc "select to_regclass('public.users') is not null")" = "t" ]; then
  echo "Mapping ODOS-only roles and module grants to HRMS ..."
  psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL'
update public.users set role = 'user'
  where role in ('hse_super_admin', 'dc_super_admin');
update public.users
  set module_access = array(select m from unnest(module_access) m where m = 'hrms')
  where module_access is not null;
update public.users
  set module_view_only = array(select m from unnest(module_view_only) m where m = 'hrms')
  where module_view_only is not null;
SQL
fi

echo "Row counts after import:"
while read -r t; do
  [ -z "$t" ] && continue
  printf "  %-36s %s\n" "$t" "$(psql "$URL" -Atc "select count(*) from public.\"$t\"" 2>/dev/null || echo missing)"
done < "$TABLES"
echo "Done. Compare these counts with the export, then delete the dump file."
