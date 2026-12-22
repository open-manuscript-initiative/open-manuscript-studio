#!/usr/bin/env bash
# Exercise pull decisions and exit codes without depending on either registry.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export PATH="$tmp:$PATH" LOG="$tmp/commands" GITHUB_WORKSPACE="$tmp/workspace"
export GITHUB_RUN_ID=123 GITHUB_RUN_ATTEMPT=2 GITHUB_JOB=print
cat > "$tmp/docker" <<'MOCK'
#!/usr/bin/env bash
echo "$*" >> "$LOG"
case "$1" in
  pull) [[ "$2" == "$AVAILABLE" ]] ;;
  run) exit "${RUN_EXIT:-0}" ;;
  exec) exit 17 ;;
  cp|rm) exit 0 ;;
  *) exit 99 ;;
esac
MOCK
printf '%s\n' '#!/bin/sh' 'echo "$GITHUB_WORKSPACE/cache"' > "$tmp/npm"
chmod +x "$tmp/docker" "$tmp/npm"
helper=scripts/press-ci-container.sh
expect() { grep -Fq -- "$1" "$LOG" || { cat "$LOG"; exit 1; }; }
export AVAILABLE=docker.io/library/debian:trixie-slim
bash "$helper" start trixie-slim
expect "pull $AVAILABLE"
expect "$AVAILABLE sleep infinity"
expect '--pull=never'
[[ $(grep -c '^pull ' "$LOG") == 1 ]]

: > "$LOG"
export AVAILABLE=public.ecr.aws/docker/library/debian:trixie
bash "$helper" start trixie > "$tmp/out"
[[ $(head -n 1 "$LOG") == 'pull docker.io/library/debian:trixie' ]]
expect "pull $AVAILABLE"
expect "$AVAILABLE sleep infinity"
expect '--name omi-press-123-2-print'
status=0
bash "$helper" "$tmp/step.sh" || status=$?
[[ $status == 17 ]]
expect 'omi-press-123-2-print bash -eo pipefail'
bash "$helper" stop
expect 'rm -f omi-press-123-2-print'

: > "$LOG"
export AVAILABLE=none
if bash "$helper" start trixie > "$tmp/out"; then exit 1; fi
[[ $(wc -l < "$LOG") == 2 ]]
grep -q '^::error::Failed to pull' "$tmp/out"

# A failed container start must not be retried as a download problem.
: > "$LOG"
export AVAILABLE=docker.io/library/debian:trixie
status=0
RUN_EXIT=23 bash "$helper" start trixie || status=$?
[[ $status == 23 && $(grep -c '^pull ' "$LOG") == 1 ]]
echo 'Press container fallback and failure handling passed.'
