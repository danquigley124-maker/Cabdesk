#!/usr/bin/env bash
# Apply migrations + seed to a throwaway local Postgres database and run the SQL tests.
# Needs Postgres 15+ with PostGIS. Usage: scripts/test-db.sh   (PGHOST/PGUSER as usual)
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-cabdesk_test}"
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
dropdb --if-exists "$DB"
createdb "$DB"
"${PSQL[@]}" -f supabase/tests/_supabase_stub.sql
for f in supabase/migrations/*.sql; do echo "migrate  $f"; "${PSQL[@]}" -f "$f"; done
echo "seed     supabase/seed.sql"; "${PSQL[@]}" -f supabase/seed.sql
for f in supabase/tests/[0-9]*.sql; do
  echo "test     $f"
  # Only NOTICE "ok - ..." lines and errors are shown.
  if ! "${PSQL[@]}" -o /dev/null -c '\set VERBOSITY terse' -f "$f" 2>&1 \
       | sed -e 's/^psql:[^ ]* //' -e 's/^NOTICE:  /  /'; then
    echo "database tests FAILED"; exit 1
  fi
done
echo "all database tests passed"
