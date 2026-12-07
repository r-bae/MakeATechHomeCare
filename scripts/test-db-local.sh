#!/usr/bin/env bash
# Applies every migration to a throwaway local Postgres database and runs the SQL
# test files. A minimal stand-in replaces the Supabase-managed auth schema, so
# this checks schema, policies and functions; it is not a substitute for
# `supabase db query --linked --file ...` against a real development project.
set -euo pipefail
cd "$(dirname "$0")/.."
db="mat_test_$$"
cleanup() { dropdb --if-exists "$db" >/dev/null 2>&1 || true; }
trap cleanup EXIT
createdb "$db"
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
create table auth.users (
  id uuid primary key,
  email text,
  raw_user_meta_data jsonb not null default '{}',
  email_confirmed_at timestamptz
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
SQL
for migration in supabase/migrations/*.sql; do
  run -f "$migration"
done
for test in tests/*.sql; do
  echo "== $test"
  run -f "$test"
done
