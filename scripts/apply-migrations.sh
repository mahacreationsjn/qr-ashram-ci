#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════
# QR-Ashram — Apply pending database migrations to school-db (production)
# ═══════════════════════════════════════════════════════════════════════════
#
# Usage:  sudo ./scripts/apply-migrations.sh
#
# This script:
#   1. Reads all migration files from supabase/migrations/
#   2. Compares against schema_migrations in school-db
#   3. Applies any pending migrations in chronological order
#   4. Records each applied migration in schema_migrations
#   5. Exits non-zero on any failure (safe — already-applied migrations are skipped)
#
# Run BEFORE every `vercel --prod` deployment.
# ═══════════════════════════════════════════════════════════════════════════

set -euo pipefail

MIGRATIONS_DIR="$(cd "$(dirname "$0")/../supabase/migrations" && pwd)"
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DB_CONTAINER="school-db"
DB_USER="postgres"
DB_NAME="postgres"

"$ROOT_DIR/scripts/validate-migrations.sh"

# Verify container is running
if ! docker ps --format '{{.Names}}' | grep -q "^${DB_CONTAINER}$"; then
  echo "ERROR: Container '${DB_CONTAINER}' is not running."
  exit 1
fi

# Get list of already-applied migrations
if docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c \
  "SELECT to_regclass('public.schema_migrations');" | grep -q '^schema_migrations$'; then
  APPLIED=$(docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c \
    "SELECT version FROM schema_migrations ORDER BY version;")
else
  APPLIED=""
fi

PENDING=0
FAILED=0

for sql_file in "$MIGRATIONS_DIR"/*.sql; do
  filename=$(basename "$sql_file")
  version=$(echo "$filename" | grep -oP '^\d+')

  if echo "$APPLIED" | grep -q "^${version}$"; then
    continue
  fi

  echo "Applying: $filename ..."
  if cat "$sql_file" | docker exec -i "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" --set ON_ERROR_STOP=on 2>&1; then
    docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -c \
      "CREATE TABLE IF NOT EXISTS public.schema_migrations (version character varying(14) PRIMARY KEY); INSERT INTO schema_migrations (version) VALUES ('${version}') ON CONFLICT DO NOTHING;"
    echo "  ✅ Applied and recorded: $version"
    PENDING=$((PENDING + 1))
  else
    echo "  ❌ FAILED: $filename"
    FAILED=$((FAILED + 1))
    exit 1
  fi
done

if [ "$PENDING" -eq 0 ]; then
  echo "All migrations already applied. Nothing to do."
else
  echo "Applied $PENDING migration(s). $FAILED failure(s)."
fi

exit 0
