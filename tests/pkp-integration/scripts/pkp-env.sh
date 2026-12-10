#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPOSITORY_DIR="$(cd "$ENV_DIR/../.." && pwd)"
COMPOSE_FILE="$ENV_DIR/compose.yml"
RUNTIME_DIR="$ENV_DIR/runtime"
PLUGIN_DIR="$RUNTIME_DIR/plugin"
LOG_DIR="$RUNTIME_DIR/logs"

usage() {
  cat <<'USAGE'
Usage: pkp-env.sh <prepare|config|up|verify|test|logs|down> [ojs|omp]

  prepare  Clone the matching OMI plugin when runtime/plugin is absent.
  config   Validate and render the Docker Compose configuration.
  up       Build PKP/Studio and create the signed workflow fixture.
  verify   Check health, plugin loading and PKP <-> Studio connectivity.
  test     Run the stateful Playwright workflow E2E suite and verify writeback.
  logs     Save Compose status and logs under runtime/logs.
  down     Stop the environment and delete its ephemeral test volumes.
USAGE
}

fail() {
  printf 'PKP integration environment: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "required command not found: $1"
}

ACTION="${1:-}"
PLATFORM="${2:-${PKP_PLATFORM:-ojs}}"

case "$ACTION" in
  prepare|config|up|verify|test|logs|down) ;;
  -h|--help|help|'')
    usage
    exit 0
    ;;
  *)
    usage >&2
    fail "unknown action: $ACTION"
    ;;
esac

case "$PLATFORM" in
  ojs)
    PLUGIN_REPOSITORY="https://github.com/open-manuscript-initiative/omi-ojs-plugin.git"
    ;;
  omp)
    PLUGIN_REPOSITORY="https://github.com/open-manuscript-initiative/omi-omp-plugin.git"
    ;;
  *)
    fail "platform must be 'ojs' or 'omp', received: $PLATFORM"
    ;;
esac

export PKP_PLATFORM="$PLATFORM"
export PKP_VERSION="${PKP_VERSION:-3_5_0-7}"
# OMP -6 has a source tag but no published official image yet. The Dockerfile
# replaces the entire -5 application with the pinned -6 release source.
if [[ "$PLATFORM" == "omp" && "$PKP_VERSION" == "3_5_0-6" ]]; then
  export PKP_IMAGE_VERSION="3_5_0-5"
else
  export PKP_IMAGE_VERSION="$PKP_VERSION"
fi
if [[ -z "${PKP_RELEASE_TIER:-}" ]]; then
  if [[ "$PLATFORM" == "ojs" && ( "$PKP_VERSION" == "3_5_0-4" || "$PKP_VERSION" == "3_5_0-5" || "$PKP_VERSION" == "3_5_0-6" || "$PKP_VERSION" == "3_5_0-7" ) ]]; then
    PKP_RELEASE_TIER="stable"
  else
    PKP_RELEASE_TIER="preview"
  fi
fi
export PKP_RELEASE_TIER

VERSION_SLUG="${PKP_VERSION//_/-}"
FIXTURE_FILE="$RUNTIME_DIR/fixture-$PLATFORM-$PKP_VERSION.json"
ACCEPTANCE_FILE="$RUNTIME_DIR/acceptance-$PLATFORM-$PKP_VERSION.json"

export PKP_HTTP_PORT="${PKP_HTTP_PORT:-8080}"
export STUDIO_API_HTTP_PORT="${STUDIO_API_HTTP_PORT:-3001}"
export COMPOSE_PROJECT_NAME="${PKP_COMPOSE_PROJECT_NAME:-omi-pkp-$PLATFORM-$VERSION_SLUG}"
export PKP_PUBLIC_BASE_URL="${PKP_PUBLIC_BASE_URL:-http://pkp.test:$PKP_HTTP_PORT}"
export STUDIO_PUBLIC_BASE_URL="${STUDIO_PUBLIC_BASE_URL:-http://127.0.0.1:$STUDIO_API_HTTP_PORT}"
export PKP_INTEGRATION_SHARED_SECRET="${PKP_INTEGRATION_SHARED_SECRET:-89abcdef0123456789abcdef0123456789abcdef0123456789abcdef01234567}"

compose() {
  docker compose \
    --project-name "$COMPOSE_PROJECT_NAME" \
    --project-directory "$ENV_DIR" \
    --file "$COMPOSE_FILE" \
    "$@"
}

prepare_plugin() {
  require_command git
  mkdir -p "$RUNTIME_DIR"

  if [[ -f "$PLUGIN_DIR/version.xml" && -f "$PLUGIN_DIR/StudioIntegrationPlugin.php" ]]; then
    if grep -R -F -q "omi-integration/1/$PLATFORM" "$PLUGIN_DIR"; then
      printf 'Using existing %s plugin source at %s.\n' "$PLATFORM" "$PLUGIN_DIR" >&2
      return
    fi
    fail "$PLUGIN_DIR contains a plugin for a different PKP platform"
  fi

  if [[ -e "$PLUGIN_DIR" ]]; then
    fail "$PLUGIN_DIR exists but is not a valid studioIntegration plugin checkout"
  fi

  git clone \
    --depth 1 \
    --branch "${PKP_PLUGIN_REF:-main}" \
    "$PLUGIN_REPOSITORY" \
    "$PLUGIN_DIR"
}

is_pkp_installed() {
  compose exec -T pkp sh -c \
    "grep -Eq '^[[:space:]]*installed[[:space:]]*=[[:space:]]*On' /var/www/html/config.inc.php" \
    >/dev/null 2>&1
}

install_pkp() {
  if is_pkp_installed; then
    printf '%s %s is already installed.\n' "${PLATFORM^^}" "$PKP_VERSION"
    return
  fi

  mkdir -p "$LOG_DIR"
  printf 'Installing %s %s with the native PKP CLI installer...\n' "${PLATFORM^^}" "$PKP_VERSION"

  {
    printf '\n'
    printf '\n'
    printf '/var/www/files\n'
    printf '%s\n' "${PKP_ADMIN_USERNAME:-omiadmin}"
    printf '%s\n' "${PKP_ADMIN_PASSWORD:-omi-test-admin}"
    printf '%s\n' "${PKP_ADMIN_PASSWORD:-omi-test-admin}"
    printf '%s\n' "${PKP_ADMIN_EMAIL:-admin@example.test}"
    printf 'mariadb\n'
    printf 'pkp-db\n'
    printf 'pkp\n'
    printf 'omi_pkp_test_only\n'
    printf 'pkp\n'
    printf 'omi-%s-integration-test\n' "$PLATFORM"
    printf 'n\n'
    printf 'y\n'
  } | compose exec -T pkp php tools/install.php 2>&1 | tee "$LOG_DIR/pkp-install.log"

  is_pkp_installed || fail "PKP CLI installation did not set installed = On"
}

configure_pkp_test_hosts() {
  printf 'Allowing the isolated PKP test host...\n'
  compose exec -T pkp php -r '
    $path = "/var/www/html/config.inc.php";
    $config = file_get_contents($path);
    if ($config === false) {
        fwrite(STDERR, "Unable to read PKP configuration\n");
        exit(1);
    }
    $replacement = "allowed_hosts = " . chr(39)
        . "[\"pkp.test\", \"127.0.0.1\", \"localhost\", \"pkp\"]"
        . chr(39);
    // Match only the active setting. The template contains a commented
    // allowed_hosts example immediately before it, which must remain ignored.
    $updated = preg_replace(
        "/^[ \\t]*allowed_hosts[ \\t]*=.*$/m",
        $replacement,
        $config,
        1,
        $count
    );
    if ($updated === null || $count !== 1 || file_put_contents($path, $updated) === false) {
        fwrite(STDERR, "Unable to configure PKP test hosts\n");
        exit(1);
    }
  '

  compose exec -T pkp grep -Eq \
    '^[[:space:]]*allowed_hosts[[:space:]]*=.*pkp\.test' \
    /var/www/html/config.inc.php \
    || fail "PKP active allowed_hosts setting was not updated"

  # Apache may keep config.inc.php in OPcache after the CLI installer has
  # completed. Restart the disposable container so browser requests observe
  # the updated allowlist, then prove the exact Host header before continuing.
  compose restart pkp
  for _attempt in {1..60}; do
    if compose exec -T pkp curl -fsS \
      -H 'Host: pkp.test' \
      http://127.0.0.1/ \
      >/dev/null 2>&1; then
      printf 'PKP accepts the isolated browser test host.\n'
      return
    fi
    sleep 2
  done
  fail "PKP did not accept the isolated browser test host after restart"
}

install_plugin_descriptor() {
  printf 'Registering the studioIntegration plugin descriptor...\n'
  compose exec -T pkp php \
    lib/pkp/tools/installPluginVersion.php \
    plugins/generic/studioIntegration/version.xml \
    2>&1 | tee "$LOG_DIR/plugin-install.log"
}

create_workflow_fixture() {
  local temporary_fixture="$FIXTURE_FILE.tmp"
  printf 'Creating the %s journal/press workflow fixture...\n' "${PLATFORM^^}"
  compose exec -T pkp php tools/omiIntegrationFixture.php \
    "$PLATFORM" \
    "$PKP_PUBLIC_BASE_URL" \
    "$STUDIO_PUBLIC_BASE_URL" \
    "$PKP_INTEGRATION_SHARED_SECRET" \
    > "$temporary_fixture"
  node -e \
    "const fs=require('node:fs');const value=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));if(value.platform!==process.argv[2]||!value.context?.id||!value.reviewAssignmentId)process.exit(1)" \
    "$temporary_fixture" "$PLATFORM"
  mv "$temporary_fixture" "$FIXTURE_FILE"
}

register_studio_integration() {
  printf 'Registering the %s fixture in Studio...\n' "${PLATFORM^^}"
  compose exec -T \
    -e OMI_INTEGRATION_SHARED_SECRET="$PKP_INTEGRATION_SHARED_SECRET" \
    studio-api \
    node dist/cli/addIntegration.js \
      "--platform=$PLATFORM" \
      "--id=omi-e2e-$PLATFORM" \
      "--name=OMI E2E ${PLATFORM^^}" \
      "--base-url=$PKP_PUBLIC_BASE_URL"
}

verify_review_writeback() {
  compose exec -T pkp php tools/omiIntegrationFixture.php \
    "$PLATFORM" \
    "$PKP_PUBLIC_BASE_URL" \
    "$STUDIO_PUBLIC_BASE_URL" \
    "$PKP_INTEGRATION_SHARED_SECRET" \
    verify-review \
    | tee "$LOG_DIR/review-writeback-$PLATFORM-$PKP_VERSION.json"
}

write_acceptance_evidence() {
  require_command git
  require_command node

  local studio_commit
  local plugin_commit
  studio_commit="$(git -C "$REPOSITORY_DIR" rev-parse HEAD)"
  plugin_commit="$(git -C "$PLUGIN_DIR" rev-parse HEAD)"

  node - "$ACCEPTANCE_FILE" "$PLATFORM" "$PKP_VERSION" "$PKP_RELEASE_TIER" "$studio_commit" "$plugin_commit" <<'NODE'
const fs = require('node:fs');
const [
  outputPath,
  platform,
  pkpVersion,
  releaseTier,
  studioCommit,
  pluginCommit,
] = process.argv.slice(2);

const evidence = {
  schemaVersion: 1,
  platform,
  pkpVersion,
  releaseTier,
  studioCommit,
  pluginCommit,
  protocol: `omi-integration/1/${platform}`,
  generatedAt: new Date().toISOString(),
  checks: {
    installationAndHealth: true,
    capabilityDiscovery: true,
    signedEditorAndAuthorLaunches: true,
    reviewerDoubleAnonymousIsolation: true,
    assignmentScopedFileAccess: true,
    replayProtection: true,
    requiredReviewFormGate: true,
    authorAndEditorFeedbackSeparation: true,
    reviewFormPersistenceInPkp: true,
    reviewerRecommendationPersistenceInPkp: platform === 'ojs',
  },
};

fs.writeFileSync(outputPath, JSON.stringify(evidence, null, 2) + '\n');
NODE

  printf 'Acceptance evidence saved to %s.\n' "$ACCEPTANCE_FILE"
}

wait_for_services() {
  require_command node
  node "$SCRIPT_DIR/wait-for-http.mjs" \
    "http://127.0.0.1:$STUDIO_API_HTTP_PORT/api/health" \
    240000
  node "$SCRIPT_DIR/wait-for-http.mjs" \
    "http://127.0.0.1:$PKP_HTTP_PORT/index/install" \
    240000
}

verify_environment() {
  require_command node

  node "$SCRIPT_DIR/wait-for-http.mjs" \
    "http://127.0.0.1:$STUDIO_API_HTTP_PORT/api/health" \
    120000
  node "$SCRIPT_DIR/wait-for-http.mjs" \
    "http://127.0.0.1:$PKP_HTTP_PORT/" \
    120000

  is_pkp_installed || fail "PKP is not installed"

  compose exec -T pkp grep -Eq \
    '^[[:space:]]*allowed_hosts[[:space:]]*=.*pkp\.test' \
    /var/www/html/config.inc.php

  compose exec -T pkp sh -c \
    "grep -R -F -q 'omi-integration/1/$PLATFORM' /var/www/html/plugins/generic/studioIntegration"

  compose exec -T pkp php -r '
    require "tools/bootstrap.php";
    $versionDao = \PKP\db\DAORegistry::getDAO("VersionDAO");
    $version = $versionDao->getCurrentVersion("plugins.generic", "studioIntegration");
    if (!$version) {
        fwrite(STDERR, "studioIntegration plugin descriptor is not registered\n");
        exit(1);
    }
    require_once "plugins/generic/studioIntegration/StudioIntegrationPlugin.php";
    $class = \APP\plugins\generic\studioIntegration\StudioIntegrationPlugin::class;
    if (
        class_exists($class, false)
        && is_subclass_of($class, \PKP\plugins\GenericPlugin::class)
    ) {
        fwrite(STDOUT, "studioIntegration plugin class loaded\n");
        exit(0);
    }
    fwrite(STDERR, "studioIntegration plugin class did not load\n");
    exit(1);
  '

  [[ -s "$FIXTURE_FILE" ]] || fail "workflow fixture metadata is missing: $FIXTURE_FILE"
  node -e \
    "const fs=require('node:fs');const value=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));if(value.platform!==process.argv[2]||!value.submission?.id||!value.reviewAssignmentId||!value.sourceFileId)process.exit(1)" \
    "$FIXTURE_FILE" "$PLATFORM"

  compose exec -T pkp php tools/omiIntegrationFixture.php \
    "$PLATFORM" \
    "$PKP_PUBLIC_BASE_URL" \
    "$STUDIO_PUBLIC_BASE_URL" \
    "$PKP_INTEGRATION_SHARED_SECRET" \
    >/dev/null

  compose exec -T pkp sh -c \
    "curl -fsS http://studio-api:3001/api/health | grep -F -q '\"status\":\"ok\"'"

  compose exec -T studio-api node -e \
    "fetch(process.argv[1]).then(response=>{if(response.status>=500)process.exit(1);console.log('Studio reached PKP with HTTP '+response.status)}).catch(error=>{console.error(error);process.exit(1)})" \
    "$PKP_PUBLIC_BASE_URL/"

  compose exec -T studio-api node -e \
    "require('node:dns').lookup('pkp-db',error=>process.exit(error?0:1))"

  compose exec -T pkp php -r \
    'exit(gethostbyname("studio-db") === "studio-db" ? 0 : 1);'

  printf '%s integration environment is healthy.\n' "${PLATFORM^^}"
}

collect_logs() {
  require_command docker
  mkdir -p "$LOG_DIR"
  compose ps --all > "$LOG_DIR/compose-ps.txt" 2>&1 || true
  compose logs --no-color --timestamps > "$LOG_DIR/compose.log" 2>&1 || true
  printf 'Diagnostics saved to %s.\n' "$LOG_DIR"
}

case "$ACTION" in
  prepare)
    prepare_plugin
    ;;
  config)
    require_command docker
    prepare_plugin
    compose config --quiet
    compose config
    ;;
  up)
    require_command docker
    prepare_plugin
    mkdir -p "$LOG_DIR"
    compose up --detach --build
    wait_for_services
    install_pkp
    configure_pkp_test_hosts
    install_plugin_descriptor
    create_workflow_fixture
    register_studio_integration
    ;;
  verify)
    require_command docker
    verify_environment
    ;;
  test)
    require_command node
    cd "$REPOSITORY_DIR"
    if [[ "$PLATFORM" == "ojs" && ! -s "$RUNTIME_DIR/journal-epub.json" ]]; then
      EPUBCHECK_JAR="${EPUBCHECK_JAR:-/opt/epubcheck/epubcheck.jar}" PKP_EPUB_FIXTURE="$RUNTIME_DIR/journal-epub.json" \
        node --test --test-name-pattern='journal EPUB keeps' --experimental-strip-types \
          --import ./tests/register-ts-extension-loader.mjs tests/ojs-issue-project.test.ts
    fi
    PKP_BASE_URL="$PKP_PUBLIC_BASE_URL" \
      STUDIO_API_BASE_URL="http://127.0.0.1:$STUDIO_API_HTTP_PORT" \
      PKP_FIXTURE_FILE="$FIXTURE_FILE" \
      PKP_PLATFORM="$PLATFORM" \
      PKP_VERSION="$PKP_VERSION" \
      npx playwright test --config=playwright.pkp.config.ts
    verify_review_writeback
    write_acceptance_evidence
    ;;
  logs)
    collect_logs
    ;;
  down)
    require_command docker
    compose down --volumes --remove-orphans
    ;;
esac
