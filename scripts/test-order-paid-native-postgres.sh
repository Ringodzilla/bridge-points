#!/usr/bin/env bash
# Runs the existing retry suite against native PostgreSQL and real Prisma.
# Requires initdb, pg_ctl, createdb, psql on PATH (or PG_BIN), PostgreSQL share
# directory (PG_SHARE when relocating binaries), and a non-root user.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "$(id -u)" = 0 ]; then echo "Run as an unprivileged user" >&2; exit 1; fi
pg_bin=${PG_BIN:-$(dirname "$(command -v initdb)")}
fixture_dir=$(mktemp -d)
chmod 700 "$fixture_dir"
port=${BRIDGEPOINT_PG_FIXTURE_PORT:-55439}
if ! [[ "$port" =~ ^[0-9]+$ ]] || [ "$port" -lt 1024 ] || [ "$port" -gt 65535 ]; then
  echo "Invalid fixture port" >&2; exit 1
fi
cleanup() {
  "$pg_bin/pg_ctl" -D "$fixture_dir/data" -m fast -w stop >/dev/null 2>&1 || true
  # Regenerate the ordinary SQLite Prisma Client even when a PG test fails.
  npm exec -- prisma generate --schema prisma/schema.prisma >/dev/null 2>&1 || true
  rm -rf "$fixture_dir"
}
trap cleanup EXIT
umask 077
openssl rand -hex 24 > "$fixture_dir/password"
args=()
if [ -n "${PG_SHARE:-}" ]; then args+=(-L "$PG_SHARE"); fi
"$pg_bin/initdb" -D "$fixture_dir/data" "${args[@]}" -U fixture --auth-local=reject --auth-host=scram-sha-256 --pwfile="$fixture_dir/password" --locale=C.UTF-8 -E UTF8 >/dev/null
"$pg_bin/pg_ctl" -D "$fixture_dir/data" -l "$fixture_dir/server.log" -o "-c listen_addresses=127.0.0.1 -c unix_socket_directories='' -p $port" -w start
export PGPASSWORD=$(cat "$fixture_dir/password")
"$pg_bin/createdb" -h 127.0.0.1 -p "$port" -U fixture bridgepoint_retry_fixture
"$pg_bin/psql" -h 127.0.0.1 -p "$port" -U fixture -d bridgepoint_retry_fixture -Atc 'select version(), current_database(), inet_server_addr(), current_user;'
export BRIDGEPOINT_NATIVE_PG_TEST_URL="postgresql://fixture:$PGPASSWORD@127.0.0.1:$port/bridgepoint_retry_fixture"
export DATABASE_URL="$BRIDGEPOINT_NATIVE_PG_TEST_URL" DIRECT_URL="$BRIDGEPOINT_NATIVE_PG_TEST_URL"
# No configured DB URL is consulted; use the exact production schema and migrations.
npm exec -- prisma migrate deploy --schema prisma-postgres/schema.prisma
npm exec -- prisma generate --schema prisma-postgres/schema.prisma
export BRIDGEPOINT_PG_RESULT_LOG="$fixture_dir/results.jsonl"
npm exec -- vitest run tests/unit/order-paid-retry.server.test.ts
cat "$BRIDGEPOINT_PG_RESULT_LOG"
