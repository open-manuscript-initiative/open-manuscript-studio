#!/usr/bin/env bash
# A private cluster and empty destination databases isolate this drill from user data.
set -euo pipefail
umask 077
root=$(pwd)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/omi-restore-XXXXXXXX")
pgbin=${OMI_TEST_PG_BIN:-$(pg_config --bindir)}
export PATH="$pgbin:$PATH"
api_pid=
cleanup() {
  if [[ -n "$api_pid" ]]; then kill "$api_pid" 2>/dev/null || true; wait "$api_pid" || true; fi
  pg_ctl -D "$tmp/cluster" -m fast stop >/dev/null 2>&1 || true
  rm -rf -- "$tmp"
}
trap cleanup EXIT
free_port() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])'; }
export PGHOST=127.0.0.1 PGPORT=$(free_port) PGUSER=restore_owner
export PGPASSWORD=$(node -p "require('node:crypto').randomBytes(24).toString('hex')")
echo "$PGPASSWORD" > "$tmp/password"
initdb -D "$tmp/cluster" -U "$PGUSER" --auth=scram-sha-256 --pwfile="$tmp/password" --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D "$tmp/cluster" -o "-h 127.0.0.1 -p $PGPORT -c unix_socket_directories=''" -l "$tmp/pg.log" -w start >/dev/null
# psql and pg_restore also authenticate the cluster with its unique test password.
url="postgresql://$PGUSER:$PGPASSWORD@127.0.0.1:$PGPORT"
for db in source_studio source_identity restored_studio restored_identity; do createdb "$db"; done
export DATABASE_URL="$url/source_studio" IDENTITY_DATABASE_URL="$url/source_identity"
npm --prefix server run prisma:migrate:deploy
npm --prefix server run prisma:migrate:identity:deploy
run_fixture() { node --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs tests/release-restore-drill.mjs "$@"; }
run_fixture prepare "$tmp/manuscript.omi.zip"
checksum=$(sha256sum "$tmp/manuscript.omi.zip" | cut -d' ' -f1)
owner='61b3a5cc-d8c5-4765-a395-74a768827757'
for db in source_studio source_identity; do
  psql -X -v ON_ERROR_STOP=1 -d "$db" -c "INSERT INTO users (id,email,password_hash,full_name,updated_at) VALUES ('$owner','restore@example.invalid','synthetic','Restore fixture',now())"
done
bytes=$(base64 -w0 "$tmp/manuscript.omi.zip")
psql -X -v ON_ERROR_STOP=1 -d source_studio <<SQL
INSERT INTO collaborative_documents (id,title,owner_user_id,updated_at) VALUES ('restore-study','Restore fixture','$owner',now());
INSERT INTO collaborative_document_packages (document_id,package_bytes,checksum,package_version,updated_at)
VALUES ('restore-study',decode('$bytes','base64'),'$checksum','0.1.0-alpha.1',now());
SQL

node scripts/backup-reviewed-migration.mjs "$root" "$tmp/snapshot"
tar -cf "$tmp/runtime.tar" dist server/dist server/node_modules server/package.json package.json
sha256sum "$tmp/runtime.tar" > "$tmp/runtime.sha256"
mkdir "$tmp/restore"
sha256sum -c "$tmp/runtime.sha256"
tar -xf "$tmp/runtime.tar" -C "$tmp/restore"
cmp dist/index.html "$tmp/restore/dist/index.html"
for db in studio identity; do
  digest=$(node -p "require(process.argv[1]).archives.find(a => a.name === process.argv[2]).sha256" "$tmp/snapshot/database/manifest.json" "$db")
  echo "$digest  $tmp/snapshot/database/$db.dump" | sha256sum -c -
  pg_restore --exit-on-error --single-transaction -d "restored_$db" "$tmp/snapshot/database/$db.dump"
done
test "$(psql -XAt -d restored_identity -c "SELECT email FROM users WHERE id='$owner'")" = 'restore@example.invalid'
psql -XAt -d restored_studio -c "SELECT encode(package_bytes,'hex') FROM collaborative_document_packages WHERE document_id='restore-study'" | python3 -c 'import sys; sys.stdout.buffer.write(bytes.fromhex(sys.stdin.read()))' > "$tmp/reopened.omi.zip"
cmp "$tmp/manuscript.omi.zip" "$tmp/reopened.omi.zip"
run_fixture verify "$tmp/reopened.omi.zip"
export DATABASE_URL="$url/restored_studio" IDENTITY_DATABASE_URL="$url/restored_identity"
export PORT=$(free_port) API_BIND_HOST=127.0.0.1 NODE_ENV=test
export INTEGRATION_MASTER_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
(cd "$tmp/restore/server" && exec node dist/server.js) >"$tmp/api.log" 2>&1 &
api_pid=$!
for attempt in {1..40}; do
  if curl --silent --fail --noproxy '*' "http://127.0.0.1:$PORT/api/health" -o "$tmp/health.json"; then break; fi
  kill -0 "$api_pid" || { cat "$tmp/api.log"; exit 1; }
  sleep 1
done
node -e "const h=require(process.argv[1]);require('node:assert/strict').deepEqual([h.service,h.status,h.database],['open-manuscript-studio-server','ok','connected'])" "$tmp/health.json"
echo "Restored web bundle, API, Studio/identity databases and complete OMI document verified."
