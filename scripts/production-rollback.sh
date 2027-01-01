#!/usr/bin/env bash
# Rollback of a Plesk Studio deployment without rewriting manuscript databases.
# The snapshot is taken before npm ci/build, rsync, or service restarts. Its
# matching restore command runs automatically on a failed production deploy.
set -euo pipefail

usage() {
  echo "Usage: STUDIO_PREVIOUS_SHA=<old-commit> bash scripts/production-rollback.sh snapshot <snapshot-dir>" >&2
  echo "       bash <snapshot-dir>/rollback.sh restore <snapshot-dir>" >&2
  exit 2
}

action="${1:-}"
snapshot="${2:-}"
[[ "$action" == snapshot || "$action" == restore ]] || usage
[[ -n "$snapshot" && "$snapshot" == /* ]] || usage

repo="${STUDIO_REPOSITORY_DIR:-/var/www/vhosts/openmanuscript.org/studio/repository}"
web="${STUDIO_WEB_ROOT:-/var/www/vhosts/openmanuscript.org/studio/httpdocs}"
service="${STUDIO_API_SERVICE:-omi-studio-api.service}"

restart_api() {
  if systemctl restart "$service" 2>/dev/null; then return 0; fi
  if command -v sudo >/dev/null && sudo -n systemctl restart "$service"; then return 0; fi
  echo "Unable to restart $service; manual intervention required." >&2
  return 1
}

if [[ "$action" == snapshot ]]; then
  previous="${STUDIO_PREVIOUS_SHA:-}"
  [[ "$previous" =~ ^[0-9a-f]{40}$ ]] || { echo 'Missing verified previous commit SHA' >&2; exit 1; }
  git -C "$repo" cat-file -e "$previous^{commit}"
  # The deployment workflow can stream this helper from a not-yet-checked-out
  # commit, so it can snapshot before touching the working tree.
  current="${STUDIO_TARGET_SHA:-$(git -C "$repo" rev-parse HEAD)}"
  git -C "$repo" cat-file -e "$current^{commit}"

  # Explicitly reviewed SQL: additive schema and bounded data backfills. Git blob hashes pin the full SQL bytes.
  # Each deployment also requires verified Studio + Identity DB backups.
  approved_paths=(
    'server/prisma/migrations/20261231210000_hybrid_publication_signatures/migration.sql'
    'server/prisma/migrations/20261231225000_signature_preservation/migration.sql'
    'server/prisma/migrations/20261231233500_archive_renewal_schedule/migration.sql'
    'server/prisma/migrations/20270101013000_publication_signature_lifecycle/migration.sql'
    'server/prisma/migrations/20261207100000_retain_publication_source_package/migration.sql'
    'server/prisma/migrations/20261206180000_collaborative_publication_baseline/migration.sql'
    'server/prisma/migrations/20261109060000_android_closed_test_signups/migration.sql'
    'server/prisma/migrations/20261116110000_audit_retention_created_at_indexes/migration.sql'
    'server/prisma/migrations/20261116010000_add_editorial_production/migration.sql'
    'server/prisma/migrations/20261128040000_ojs_role_writeback/migration.sql'
    'server/prisma/migrations/20261128050000_translation_assignment_languages/migration.sql'
    'server/prisma/identity/migrations/20261128050000_translation_profile_languages/migration.sql'
    'server/prisma/identity/migrations/20261203060000_expand_workflow_role_preference/migration.sql'
    'server/prisma/identity/migrations/20261203070000_institution_service_subscriptions/migration.sql'
    'server/prisma/identity/migrations/20261203080000_institution_service_invitations/migration.sql'
    'server/prisma/identity/migrations/20261203090000_one_time_institution_trial/migration.sql'
    'server/prisma/identity/migrations/20261203100000_institution_monthly_service_usage/migration.sql'
    'server/prisma/identity/migrations/20261203110000_institution_billing_drafts/migration.sql'
    'server/prisma/identity/migrations/20261203120000_institution_sandbox_payments/migration.sql'
    'server/prisma/identity/migrations/20261203130000_institution_renewal_requests/migration.sql'
    'server/prisma/identity/migrations/20261203140000_institution_expiry_notices/migration.sql'
    'server/prisma/identity/migrations/20261229090000_github_identity/migration.sql'
    'server/prisma/identity/migrations/20261229110000_social_identity/migration.sql'
  )
  approved_blobs=(
    '64c6acb3c690a1870b25a7bf142af0d14966db9f'
    'fabd7acd8e061d846dbece5ff4277da360c6a189'
    '08cc3d4e12845833b055f52639ea258d4df4d8df'
    '23cb1014e4a0b111ca082a283a8bc79fb54f1a4e'
    'a00654620f60f4327ddd3245e6574d910053d3b5'
    'f742ef879e90d14e8e9a8f6a321384d9f66aa649'
    'dfc5ee96dc2cbc9bf2d1622ce494bd5b133e0bba'
    '34d086111c77bab71b3725ae99f1a531b703ed66'
    '421438c437b4000c083614b795567fde5813515d'
    '76737fc25eb0d4d5c95f070c0c5108f8ec9887fd'
    '31ead232bafec826df6e853d500fc1747ec30115'
    'b1d5066a58cdc47d0ffa958ec0c27572aa0db0d3'
    'c467057288f4165f9aa4a4305c00b3a44d855e3b'
    '86de775ef24f89fc1778325559e310adc2abdbf9'
    'a52ce9444903b6794b896fda83410aa8ca89ec6d'
    '4da77704b21616eee9b413bad2f563f8bdf35d33'
    '2e3d79542044c017dc3bd34bec48ce2031156a7a'
    '6b001bbc600d9238b7a665c0ae1afea3240d2af0'
    'a11d75fbcb0ea3ee02866630045248d9a515d772'
    '92c678b84552caff3d728d17f442f580f07b4a4f'
    'ecc5415b161ecda4ca6a6f072894e11141d792b3'
    'd33538b5266cb64a07fc45308129fca8d501f47b'
    '73c189f170ed2ed57445bae6e86c5913cc730e42'
  )
  migration_changes="$(git -C "$repo" diff --name-status "$previous" "$current" -- server/prisma/migrations server/prisma/identity/migrations)"
  needs_db_backup=false
  reviewed_present=false
  for i in "${!approved_paths[@]}"; do
    path="${approved_paths[$i]}"
    if [[ -f "$repo/$path" ]]; then
      reviewed_present=true
      if [[ "$(git -C "$repo" hash-object "$repo/$path")" != "${approved_blobs[$i]}" ]]; then
        echo "Approved migration SQL differs from its pinned reviewed blob: $path" >&2
        exit 1
      fi
    fi
  done
  if [[ -n "$migration_changes" ]]; then
    while IFS=$'\t' read -r change path rest; do
      approved=false
      if [[ "$change" == A && -n "$path" && -z "$rest" ]]; then
        for approved_path in "${approved_paths[@]}"; do
          if [[ "$path" == "$approved_path" && -f "$repo/$path" ]]; then approved=true; break; fi
        done
      fi
      if [[ "$approved" != true ]]; then
        echo "Migration changes require a reviewed database backup and manual migration rollout:" >&2
        printf "%s\n" "$migration_changes" >&2
        exit 1
      fi
    done <<< "$migration_changes"
    needs_db_backup=true
    echo 'Pinned reviewed migration delta verified; requiring PostgreSQL backups.'
  fi
  # A prior manual checkout may have skipped migrations. Check the live Prisma
  # status even when a reviewed migration is in the Git delta. Unapproved
  # pending Studio or Identity migrations must always fail closed.
  if [[ "$reviewed_present" == true ]]; then
    migration_state="$(node "$repo/scripts/reviewed-migration-status.mjs" "$repo")" || {
      echo 'Pending database migration preflight failed; refusing to deploy.' >&2
      exit 1
    }
    case "$migration_state" in
      pending)
        needs_db_backup=true
        echo 'Detected pending reviewed migration; requiring fresh database backups.'
        ;;
      applied) ;;
      *)
        echo 'Unexpected migration status, refusing to deploy.' >&2
        exit 1
        ;;
    esac
  fi
  [[ -d "$web" && -d "$repo/server/dist" && -d "$repo/server/node_modules" ]] || {
    echo 'Cannot snapshot: missing live webroot, compiled API, or runtime dependencies' >&2
    exit 1
  }
  # Never start the deploy without room for an exact pre-change runtime copy.
  # The previous node_modules are essential if npm packages change and a
  # network-independent rollback must restore the last working API.
  required="$(du -sb "$web" "$repo/server/dist" "$repo/server/node_modules" | awk '{sum += $1} END {print sum}')"
  available="$(df -B1 "$repo" | awk 'NR==2 {print $4}')"
  if [[ ! "$available" =~ ^[0-9]+$ || "$available" -lt "$((required + 104857600))" ]]; then
    echo 'Insufficient free disk space for a complete Studio runtime rollback copy' >&2
    exit 1
  fi
  [[ ! -e "$snapshot" ]] || { echo 'Snapshot directory already exists' >&2; exit 1; }
  (umask 077; mkdir -p "$snapshot/web" "$snapshot/server-dist" "$snapshot/server-modules")
  chmod 700 "$snapshot"
  printf '%s\n' "$previous" > "$snapshot/previous-sha"
  printf '%s\n' "$current" > "$snapshot/new-sha"
  if [[ "$needs_db_backup" == true ]]; then
    # This fail-closed operation must be allowed to use the database credentials
    # from server/.env. No password is echoed or written to the backup manifest.
    node "$repo/scripts/backup-reviewed-migration.mjs" "$repo" "$snapshot"
    [[ -s "$snapshot/database/studio.dump" &&
       -s "$snapshot/database/identity.dump" &&
       -s "$snapshot/database/manifest.json" ]] || {
      echo 'Pre-migration PostgreSQL backup validation failed.' >&2
      exit 1
    }
    printf '%s\n' "${approved_paths[@]}" > "$snapshot/reviewed-migration"
  fi
  rsync -a "$web/" "$snapshot/web/"
  rsync -a "$repo/server/dist/" "$snapshot/server-dist/"
  rsync -a "$repo/server/node_modules/" "$snapshot/server-modules/"
  # Keep the restore script even when git reset removes it from the checkout.
  cp "${BASH_SOURCE[0]}" "$snapshot/rollback.sh"
  chmod 700 "$snapshot/rollback.sh"
  touch "$snapshot/snapshot-complete"
  echo "Rollback snapshot ready at $snapshot (previous $previous)."
  exit 0
fi

# Fail closed: never restore from a partial or tampered snapshot.
[[ -f "$snapshot/snapshot-complete" && -f "$snapshot/previous-sha" &&
   -d "$snapshot/web" && -d "$snapshot/server-dist" &&
   -d "$snapshot/server-modules" ]] || {
  echo "Incomplete rollback snapshot: $snapshot" >&2
  exit 1
}
previous="$(<"$snapshot/previous-sha")"
[[ "$previous" =~ ^[0-9a-f]{40}$ ]] || exit 1

echo "Restoring Studio production code and web/API assets to $previous."
if [[ -f "$snapshot/reviewed-migration" ]]; then
  echo 'A reviewed migration may have run. Rollback leaves the resulting PostgreSQL schema and data unchanged; it does not undo data backfills.'
  echo 'Private pre-migration archives are available under the snapshot/database directory for a reviewed restore if ever needed.'
fi
# Preserve PostgreSQL, identity records, stored manuscripts, uploaded images,
# runtime .env files and certificates. No destructive database down-migration.
git -C "$repo" reset --hard "$previous"
# Restore the actual previous runtime bytes, not an npm ci approximation:
# a CDN outage or a changed npm registry cannot prevent this rollback.
rsync -a --delete "$snapshot/web/" "$web/"
rsync -a --delete "$snapshot/server-dist/" "$repo/server/dist/"
rsync -a --delete "$snapshot/server-modules/" "$repo/server/node_modules/"
if [[ "${STUDIO_ROLLBACK_SKIP_RESTART:-0}" != 1 ]]; then
  restart_api
  curl --fail --silent --show-error --max-time 15 http://127.0.0.1:3001/api/health >/dev/null
fi
echo "Previous Studio web/API restored; databases and user data were left untouched."
