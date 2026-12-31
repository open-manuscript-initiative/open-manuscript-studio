#!/usr/bin/env bash
# No daemon or credentials. Capture exact arguments and replay BuildKit errors.
set -euo pipefail
source scripts/build-deployment-image.sh
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export RUNNER_TEMP="$tmp" PATH="$tmp:$PATH"
cat > "$tmp/docker" <<'MOCK'
#!/usr/bin/env bash
set -eu
printf '%q ' "$@" >> "$RUNNER_TEMP/calls"
echo >> "$RUNNER_TEMP/calls"
if [[ $(wc -l < "$RUNNER_TEMP/calls") == 1 ]]; then
  echo "$MESSAGE" >&2
  exit "$FIRST"
fi
exit "$SECOND"
MOCK
chmod +x "$tmp/docker"

ecr=public.ecr.aws/docker/library
hub=docker.io/library
# Native ARM64 web failure in run 52178699353. BuildKit also emits the
# resolver error before its final summary. This must cause only one retry.
pull="failed to copy: httpReadSeeker: failed open: unexpected status from GET request to https://public.ecr.aws/v2/docker/library/nginx/manifests/sha256:abc: 429 Too Many Requests"
web="ERROR: failed to build: failed to solve: $ecr/nginx:stable-alpine: failed to resolve source metadata for $ecr/nginx:stable-alpine: $pull"
api="ERROR: failed to solve: failed to resolve source metadata for $ecr/node:24-bookworm-slim: toomanyrequests: Data limit exceeded"
native=(buildx --platform linux/arm64 --file deployment/Dockerfile.web --tag web:sha-abc-arm64
        --label 'example=one two' --cache-from type=registry,ref=web:cache
        --cache-to type=registry,ref=web:cache,mode=max,ignore-error=true --push .)
portable=(build --file deployment/Dockerfile.api --tag api:ci .)

check_build() {
  local expected=$1 attempts=$2 actual=0
  export MESSAGE=$3 FIRST=$4 SECOND=$5
  DOCKER_LIBRARY=$6
  shift 6
  : > "$tmp/calls"
  build_deployment_image "$@" > "$tmp/output" 2>&1 || actual=$?
  if [[ $actual != "$expected" || $(wc -l < "$tmp/calls") != "$attempts" ]]; then
    cat "$tmp/calls" "$tmp/output" >&2
    exit 1
  fi
  if [[ $attempts == 2 ]]; then
    # The fallback must change exactly one argument, including in push mode.
    diff -u <(head -1 "$tmp/calls" | sed "s|DOCKER_LIBRARY=$ecr|DOCKER_LIBRARY=$hub|") <(tail -1 "$tmp/calls")
    grep -Fq '::warning::Public ECR' "$tmp/output"
    [[ $DOCKER_LIBRARY == "$hub" ]]
  fi
}

check_build 0 2 "#3 ERROR: $pull
$web" 17 0 "$ecr" "${native[@]}"
grep -Fq "buildx build --progress=plain --build-arg DOCKER_LIBRARY=$ecr --platform linux/arm64" "$tmp/calls"
grep -Fq -- '--push .' "$tmp/calls"
check_build 0 2 "$api" 17 0 "$ecr" "${portable[@]}"
grep -Fq "build --progress=plain --build-arg DOCKER_LIBRARY=$hub --file deployment/Dockerfile.api" "$tmp/calls"
check_build 0 2 "ERROR: failed to solve: $pull" 17 0 "$ecr" "${native[@]}"
check_build 31 2 "$web" 17 31 "$ecr" "${native[@]}"
check_build 0 1 '' 0 99 "$ecr" "${native[@]}"
check_build 17 1 "$web" 17 0 "$hub" "${native[@]}"

# Only BuildKit knows whether a registry error belongs to the optional cache.
# A nonzero result from the image exporter must still fail the job.
check_build 23 1 "ERROR: failed to build: failed to solve: failed to push ghcr.io/example/web: error writing manifest blob: blob unknown to registry" 23 0 "$ecr" "${native[@]}"

for failure in \
  "ERROR: failed to solve: $ecr/nginx:stable-alpine: 403 Forbidden" \
  "ERROR: failed to solve: $ecr/redis:7: 429 Too Many Requests" \
  "ERROR: failed to build: failed to solve: failed to push ghcr.io/example/web: 429 Too Many Requests" \
  "ERROR: failed to solve: failed to copy: GET request to https://ghcr.io/v2/example/cache/blobs/id: 429 Too Many Requests" \
  "#8 0.1 $web
ERROR: failed to solve: process npm run build:web failed with exit code 1" \
  "ERROR: failed to solve: process npm ci received 429 Too Many Requests"; do
  check_build 17 1 "$failure" 17 0 "$ecr" "${native[@]}"
done
if compgen -G "$tmp/studio-build.*" > /dev/null; then exit 1; fi
echo 'Deployment image fallback checks passed.'
