#!/usr/bin/env bash
# A job-level container is pulled before the first Actions step, so it cannot
# switch registries after a quota or availability error. Keep one Trixie
# container for all print steps on this hosted runner.
set -euo pipefail

name="omi-press-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}-${GITHUB_JOB:?}"
case "${1:-}" in
  start)
    case "${2:-}" in
      trixie|trixie-slim) tag=$2 ;;
      *) echo 'Expected trixie or trixie-slim' >&2; exit 2 ;;
    esac
    image=
    for registry in docker.io/library public.ecr.aws/docker/library; do
      candidate="$registry/debian:$tag"
      if timeout 90s docker pull "$candidate"; then
        image=$candidate
        break
      fi
      echo "::warning::Could not pull $candidate"
    done
    if [[ -z "$image" ]]; then
      echo "::error::Failed to pull Debian $tag from both Docker Hub and Amazon ECR Public"
      exit 1
    fi

    # setup-node runs on the host. Mount only its distribution, the package
    # cache and the checkout. Do not pass runner credentials or the Docker socket.
    node_home=$(dirname "$(dirname "$(command -v node)")")
    cache="$(npm config get cache)/_cacache"
    mkdir -p "$cache"
    docker run --detach --init --pull=never --name "$name" \
      --volume "$GITHUB_WORKSPACE:$GITHUB_WORKSPACE" --workdir "$GITHUB_WORKSPACE" \
      --volume "$node_home:/opt/node:ro" --volume "$cache:/root/.npm/_cacache" \
      --env GITHUB_WORKSPACE --env CI=true --env GITHUB_ACTIONS=true --env RUNNER_TEMP=/tmp \
      --env PATH=/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
      "$image" sleep infinity
    ;;
  stop)
    docker rm -f "$name"
    ;;
  *)
    # Actions supplies the generated script as {0}. Keep stdin available to
    # commands in that script, and propagate every failing step to the runner.
    docker cp "${1:?expected a step script}" "$name:/tmp/omi-press-step.sh"
    exec docker exec --env OMI_RUN_PRESS_SMOKE --env OMI_LONG_PRESS_DRILL \
      --env OMI_PRESS_TEST_OUTPUT_DIR --env PRINT_PYTHON_BIN --env PRINT_ICC_PRINTER_CMYK \
      "$name" bash -eo pipefail /tmp/omi-press-step.sh
    ;;
esac
