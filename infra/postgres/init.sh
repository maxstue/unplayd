#!/usr/bin/env bash
# Superuser bootstrap for the app role and the extensions it needs; run it once before the
# first migration. Idempotent and independent of the database name, so the same script serves
# the local Compose/Testcontainers init and the one-time Railway bootstrap (Unplayd Operations
# runbook in Linear).
set -euo pipefail
export APP_DB_PASSWORD="${APP_DB_PASSWORD:?required}"
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --no-psqlrc --set=ON_ERROR_STOP=1 <<'SQL'
\getenv app_password APP_DB_PASSWORD
BEGIN;
SELECT 'CREATE ROLE app LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') \gexec
ALTER ROLE app WITH LOGIN PASSWORD :'app_password';
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO app', current_database()) \gexec
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO app;
-- Only superusers may create extensions here; the title search index needs trigrams.
CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public;
COMMIT;
SQL
