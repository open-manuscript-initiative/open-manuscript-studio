# Source from the portable and native CI jobs. Both use Bash with pipefail.
# Keep the selected registry for the second portable build on this runner.
build_deployment_image() {
  local -a builder status
  case "$1" in
    build)  builder=(docker build) ;;
    buildx) builder=(docker buildx build) ;;
    *) echo 'Expected build or buildx' >&2; return 2 ;;
  esac
  shift
  local log retry=false
  log=$(mktemp "${RUNNER_TEMP:?}/studio-build.XXXXXXXX") || return 1
  if "${builder[@]}" --progress=plain --build-arg "DOCKER_LIBRARY=$DOCKER_LIBRARY" "$@" 2>&1 | tee "$log"; then
    rm -f -- "$log"
    return 0
  else
    status=("${PIPESTATUS[@]}")
  fi

  # Match the final BuildKit resolver error, never a RUN command's output
  # or an unrelated rate limit while pushing the image or its cache.
  local summary='^ERROR: (failed to build: )?failed to solve: '
  local image='public[.]ecr[.]aws/docker/library/(node|nginx)[:@]'
  local pull='(GET|HEAD) request to https://public[.]ecr[.]aws/v2/docker/library/(node|nginx)/(manifests|blobs)/'
  local quota='(429 Too Many Requests|toomanyrequests)'
  if [[ $DOCKER_LIBRARY == public.ecr.aws/docker/library && ${status[1]} == 0 ]] &&
      grep -Eiq "${summary}((failed to resolve source metadata for )?${image}|failed to copy: .*${pull}).*${quota}" "$log"; then
    retry=true
  fi
  rm -f -- "$log"
  if [[ ${status[1]} != 0 ]]; then return "${status[1]}"; fi
  if [[ $retry != true ]]; then return "${status[0]}"; fi

  echo '::warning::Public ECR rate limited a base image. Retrying once with Docker Hub.'
  DOCKER_LIBRARY=docker.io/library
  "${builder[@]}" --progress=plain --build-arg "DOCKER_LIBRARY=$DOCKER_LIBRARY" "$@"
}
