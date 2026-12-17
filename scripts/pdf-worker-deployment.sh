#!/usr/bin/env bash
# Read-only drift check for CI; explicitly authorized root-only activation from
# a reviewed, root-owned staging tree. Never grant CI sudo access to this file.
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
files=(
  workers/pdfWorkerServer.js
  services/epubCheckExecutor.js
  services/vivliostylePdfRenderer.js
  services/issuePdfSlice.js
  services/pressPdf.js
  services/pressPdfPython.js
  security/pdfWorkerEnvironment.js
  security/pdfWorkerTransport.js
  security/pdfSubprocess.js
)
# Only these imports may be absent from an otherwise complete older installation.
additions=(
  security/workstationWorkspace.js
  security/workstationCancellation.js
  services/pressValidationConnection.js
)
files+=("${additions[@]}")
is_addition() {
  local name
  for name in "${additions[@]}"; do
    if [[ "$1" == "$name" ]]; then return 0; fi
  done
  return 1
}
compare() {
  local source="$1" target="$2" file rc=0 result
  for file in "$source" "$target"; do
    if [[ ! -d "$file" || -L "$file" || ! -x "$file" ]]; then
      echo 'Worker comparison directory missing, inaccessible or unsafe.' >&2
      return 2
    fi
  done
  for file in "${files[@]}"; do
    if [[ -L "$source/${file%/*}" || ! -s "$source/$file" || ! -f "$source/$file" || -L "$source/$file" || ! -r "$source/$file" ]]; then
      printf 'INVALID candidate: %s\n' "$file" >&2
      rc=2
    elif [[ -L "$target/${file%/*}" || -L "$target/$file" ]]; then
      printf 'UNSAFE installed module: %s\n' "$file" >&2
      rc=2
    elif [[ -e "$target/${file%/*}" && ( ! -d "$target/${file%/*}" || ! -x "$target/${file%/*}" ) ]]; then
      printf 'UNREADABLE installed directory: %s\n' "${file%/*}" >&2
      rc=2
    elif [[ ! -e "$target/$file" ]]; then
      printf 'MISSING installed module: %s\n' "$file"
      if [[ "$rc" != 2 ]]; then rc=1; fi
    elif [[ ! -f "$target/$file" || ! -r "$target/$file" || ! -s "$target/$file" ]]; then
      printf 'INVALID or unreadable installed module: %s\n' "$file" >&2
      rc=2
    elif cmp -s -- "$source/$file" "$target/$file"; then
      printf 'MATCH %s\n' "$file"
    else
      result=$?
      if [[ "$result" == 1 ]]; then
        printf 'DIFFERENT %s\n' "$file"
        if [[ "$rc" != 2 ]]; then rc=1; fi
      else
        printf 'COMPARISON FAILED: %s\n' "$file" >&2
        rc=2
      fi
    fi
  done
  return "$rc"
}
proof_launcher() {
  printf '%s\n' '#!/bin/sh' 'exec /opt/omi-print/preflight/venv/bin/python -I /opt/omi-print/preflight/lib/press-separation-proof.py "$@"'
}
compare_proof() {
  local candidate="$1" prefix="$2"
  if [[ ! -s "$candidate" || ! -f "$candidate" || -L "$candidate" || ! -r "$candidate" ]]; then
    echo 'INVALID proof helper candidate.' >&2; return 2
  fi
  if [[ ! -d "$prefix" || -L "$prefix" || ! -d "$prefix/lib" || -L "$prefix/lib" || ! -d "$prefix/bin" || -L "$prefix/bin" ]]; then
    echo 'INVALID installed preflight prefix.' >&2; return 2
  fi
  if [[ ! -f "$prefix/lib/press-separation-proof.py" || -L "$prefix/lib/press-separation-proof.py" ||
        ! -x "$prefix/bin/omi-press-proof" || ! -f "$prefix/bin/omi-press-proof" || -L "$prefix/bin/omi-press-proof" ]]; then
    echo 'MISSING or unsafe proof helper/launcher.'; return 1
  fi
  if cmp -s -- "$candidate" "$prefix/lib/press-separation-proof.py" &&
     proof_launcher | cmp -s - "$prefix/bin/omi-press-proof"; then
    echo 'MATCH proof helper and fixed launcher'; return 0
  fi
  echo 'DIFFERENT or unreadable proof helper/launcher'; return 1
}
die() { echo "Worker deployment: $*" >&2; exit 1; }
trusted() {
  local p="$1" mode
  while :; do
    [[ -e "$p" && ! -L "$p" && "$(stat -c %u -- "$p")" == 0 ]] || die 'Untrusted root activation path.'
    mode="$(stat -c %a -- "$p")"
    [[ $((8#$mode & 022)) == 0 ]] || die 'Writable root activation path.'
    [[ "$p" == / ]] && break
    p="$(dirname -- "$p")"
  done
}
# Both paths are private to the operator. Record absence explicitly so a
# missing backup file can never be mistaken for permission to delete a module.
backup_modules() {
  local target="$1" backup="$2" file
  for file in "${files[@]}"; do
    mkdir -p -- "$backup/${file%/*}" || return 1
    if [[ ! -e "$target/$file" && ! -L "$target/$file" ]] && is_addition "$file"; then
      : > "$backup/$file.absent" || return 1
    else
      [[ -f "$target/$file" && ! -L "$target/$file" && -s "$target/$file" ]] || return 1
      cp -a -- "$target/$file" "$backup/$file" || return 1
    fi
  done
}
restore_modules() {
  local target="$1" backup="$2" file rc=0
  for file in "${files[@]}"; do
    if [[ -f "$backup/$file.absent" && ! -e "$backup/$file" ]] && is_addition "$file"; then
      rm -f -- "$target/$file" || rc=1
    else
      cp -a -- "$backup/$file" "$target/$file" || rc=1
    fi
  done
  return "$rc"
}
smoke() {
  local dir="$1"
  # Use a fixed synthetic HTML source, never a manuscript. The real socket
  # and executor are exercised under the configured systemd sandbox.
  printf '%s' '<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:20mm}</style></head><body><p>OMI synthetic worker deployment probe</p></body></html>' > "$dir/probe.html" || return 1
  curl --fail --silent --show-error --max-time 150 --max-filesize 1048576 \
    --unix-socket /run/omi-pdf-worker.sock \
    -H 'Content-Type: application/octet-stream' -H 'x-omi-pdf-user: operator-deploy-probe' \
    --data-binary "@$dir/probe.html" http://localhost/v1/render -o "$dir/probe.pdf" || return 1
  [[ "$(head -c 5 "$dir/probe.pdf")" == '%PDF-' ]] || return 1
  curl --fail --silent --show-error --max-time 120 --max-filesize 1048576 \
    --unix-socket /run/omi-pdf-worker.sock \
    -H 'Content-Type: application/octet-stream' -H 'x-omi-pdf-user: operator-deploy-probe' \
    --data-binary "@$dir/probe.pdf" http://localhost/v1/import -o "$dir/probe-layout.html" || return 1
  grep -Fq 'OMI' "$dir/probe-layout.html" || return 1
  systemctl is-active --quiet omi-pdf-worker.service
}
activate() (
  [[ "$EUID" == 0 ]] || die 'Root required.'
  # Fixed staging path; root must populate it from an independently reviewed build.
  # Trap state must outlive the function frame on bash errexit. The activation
  # runs in a subshell, so these variables do not leak to the invoking shell.
  with_proof="${1:-no}"
  source=/root/omi-pdf-worker-candidate
  target=/opt/omi-pdf-worker
  trusted "$source"
  trusted "$target"
  exec 9>/run/omi-pdf-worker-deploy.lock
  flock -n 9 || die 'Another activation is running.'
  for file in "${files[@]}"; do
    trusted "$source/$file"
    [[ -f "$source/$file" && -s "$source/$file" ]] || die 'Missing candidate module.'
    trusted "$target/${file%/*}"
    if [[ -e "$target/$file" || -L "$target/$file" ]]; then
      trusted "$target/$file"
      [[ -f "$target/$file" && -s "$target/$file" ]] || die 'Invalid installed module.'
    else
      is_addition "$file" || die "Missing baseline module: $file"
    fi
    # Syntax check only. Never import or execute candidate JS as root.
    env -u NODE_OPTIONS -u NODE_PATH /opt/plesk/node/24/bin/node --check "$source/$file"
  done
  proof_prefix=/opt/omi-print/preflight
  proof_candidate="$source/tools/press-separation-proof.py"
  proof_target="$proof_prefix/lib/press-separation-proof.py"
  launcher_target="$proof_prefix/bin/omi-press-proof"
  old_proof=0; old_launcher=0
  if [[ "$with_proof" == yes ]]; then
    trusted "$proof_candidate"
    [[ -s "$proof_candidate" && -f "$proof_candidate" ]] || die 'Missing reviewed proof helper.'
    trusted "$proof_prefix/lib"; trusted "$proof_prefix/bin"
    # The venv is installed separately by the pinned tools installer.
    trusted "$proof_prefix/venv/bin"
    [[ -x "$proof_prefix/venv/bin/python" ]] || die 'Missing installed preflight environment.'
    if [[ -e "$proof_target" || -L "$proof_target" ]]; then
      trusted "$proof_target"; [[ -f "$proof_target" ]] || die 'Invalid installed proof helper.'
      old_proof=1
    fi
    if [[ -e "$launcher_target" || -L "$launcher_target" ]]; then
      trusted "$launcher_target"; [[ -f "$launcher_target" ]] || die 'Invalid installed proof launcher.'
      old_launcher=1
    fi
    # Parse candidate syntax only; never execute candidate Python as root.
    /usr/bin/python3 -I -c 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())' "$proof_candidate"
  fi
  systemctl is-active --quiet omi-pdf-worker.socket || die 'Socket must be active.'
  systemctl is-active --quiet omi-pdf-worker.service || die 'Worker must be active.'
  modules_match=0; proof_match=1
  if compare "$source" "$target"; then modules_match=1
  else [[ "$?" == 1 ]] || die 'Unable to compare candidate.'; fi
  if [[ "$with_proof" == yes ]]; then
    if compare_proof "$proof_candidate" "$proof_prefix"; then proof_match=1
    else [[ "$?" == 1 ]] || die 'Unable to compare proof candidate.'; proof_match=0; fi
  fi
  if [[ "$modules_match" == 1 && "$proof_match" == 1 ]]; then
    if [[ "$with_proof" == yes ]]; then echo 'All selected worker files already match; no restart.'
    else echo 'All worker modules already match; no restart.'; fi
    return
  fi
  backup="$(mktemp -d /root/omi-pdf-worker-backup.XXXXXXXX)"
  backup_modules "$target" "$backup" || die 'Incomplete module backup.'
  if [[ "$with_proof" == yes ]]; then
    printf 'proof_existed=%s\nlauncher_existed=%s\n' "$old_proof" "$old_launcher" > "$backup/proof-presence.txt"
    if [[ "$old_proof" == 1 ]]; then cp -a -- "$proof_target" "$backup/press-separation-proof.py"; fi
    if [[ "$old_launcher" == 1 ]]; then cp -a -- "$launcher_target" "$backup/omi-press-proof"; fi
  fi
  probe="$(mktemp -d /root/omi-pdf-worker-probe.XXXXXXXX)"
  # Maintenance window required: stop socket admission before replacing modules.
  # Recover the previous complete set on any caught failure, including smoke.
  rollback() {
    local rc=$? restore_failed=0
    trap - EXIT INT TERM
    set +e
    if [[ "$rc" != 0 ]]; then
      echo 'Activation failed; restoring previous module set.' >&2
      systemctl stop omi-pdf-worker.socket omi-pdf-worker.service || restore_failed=1
      if [[ "$restore_failed" == 0 ]]; then
        restore_modules "$target" "$backup" || restore_failed=1
      fi
      if [[ "$restore_failed" == 0 && "$with_proof" == yes ]]; then
        if [[ "$old_proof" == 1 ]]; then cp -a -- "$backup/press-separation-proof.py" "$proof_target" || restore_failed=1
        else rm -f -- "$proof_target" || restore_failed=1; fi
        if [[ "$old_launcher" == 1 ]]; then cp -a -- "$backup/omi-press-proof" "$launcher_target" || restore_failed=1
        else rm -f -- "$launcher_target" || restore_failed=1; fi
      fi
      if [[ "$restore_failed" == 0 ]]; then
        systemctl start omi-pdf-worker.socket && systemctl start omi-pdf-worker.service && smoke "$probe" || restore_failed=1
      fi
      if [[ "$restore_failed" != 0 ]]; then
        systemctl stop omi-pdf-worker.socket omi-pdf-worker.service
        echo "ROLLBACK FAILED; worker stop requested; verify service state before manual recovery. Backup: $backup" >&2
      else
        echo "Previous modules restored and render/import smoke passed. Backup: $backup" >&2
      fi
    fi
    rm -rf -- "$probe"
    exit "$rc"
  }
  trap rollback EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  systemctl stop omi-pdf-worker.socket omi-pdf-worker.service
  for file in "${files[@]}"; do
    install -o root -g root -m 0644 "$source/$file" "$target/$file"
  done
  compare "$source" "$target"
  if [[ "$with_proof" == yes ]]; then
    install -o root -g root -m 0644 "$proof_candidate" "$proof_target"
    proof_launcher > "$probe/omi-press-proof"
    install -o root -g root -m 0755 "$probe/omi-press-proof" "$launcher_target"
    compare_proof "$proof_candidate" "$proof_prefix"
    # Help and dependency checks execute only with the dedicated account.
    runuser -u omi-pdf-worker -- env -i PATH=/usr/bin:/bin LANG=C "$launcher_target" --help >/dev/null
    runuser -u omi-pdf-worker -- env -i PATH=/usr/bin:/bin LANG=C "$proof_prefix/venv/bin/python" -I -c 'import ctypes,pikepdf,PIL; from PIL import features; assert pikepdf.__version__=="10.18.3" and PIL.__version__=="12.3.0"; assert features.check("littlecms2"); ctypes.CDLL("liblcms2.so.2")'
  fi
  systemctl start omi-pdf-worker.socket
  systemctl start omi-pdf-worker.service
  smoke "$probe"
  echo "Worker activated; render/import smoke passed. Backup: $backup"
  echo 'Press-specific validation and API compatibility acceptance remain separate.'
  exit 0
)

case "${1:-}" in
  --list-modules) [[ "$#" == 1 ]] || die 'Usage: --list-modules'; printf '%s\n' "${files[@]}" ;;
  --compare) [[ "$#" == 3 ]] || die 'Usage: --compare BUILD_DIR WORKER_DIR'; compare "$2" "$3" ;;
  --compare-proof) [[ "$#" == 3 ]] || die 'Usage: --compare-proof CANDIDATE_PY PREFLIGHT_PREFIX'; compare_proof "$2" "$3" ;;
  --activate) [[ "$#" == 1 ]] || die 'Usage: --activate'; activate no ;;
  --activate-with-proof) [[ "$#" == 1 ]] || die 'Usage: --activate-with-proof'; activate yes ;;
  *) die 'Usage: --list-modules | --compare BUILD_DIR WORKER_DIR | --compare-proof CANDIDATE_PY PREFLIGHT_PREFIX | --activate | --activate-with-proof (reviewed root staging, maintenance window)' ;;
esac
