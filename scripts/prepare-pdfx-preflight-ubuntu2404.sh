#!/usr/bin/env bash
# Run only from a reviewed checkout in a root terminal.
set -Eeuo pipefail
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset PYTHONPATH PYTHONHOME PIP_INDEX_URL PIP_EXTRA_INDEX_URL PIP_TRUSTED_HOST PIP_CONFIG_FILE
prefix=/opt/omi-print/preflight
source_dir="$(cd -- "$(dirname -- "$0")" && pwd -P)"
die() { printf 'PDF/X preflight installer: %s\n' "$*" >&2; exit 1; }
trap 'rc=$?; printf "PDF/X preflight installer: failure on line %s (exit %s)\n" "$LINENO" "$rc" >&2' ERR
check() {
  test -x "$prefix/bin/omi-partial-preflight"
  test -x "$prefix/bin/omi-callas-validator"
  # Older reviewed installations may not yet have the optional proof helper.
  if test -e "$prefix/bin/omi-press-proof"; then
    test -x "$prefix/bin/omi-press-proof"
    "$prefix/bin/omi-press-proof" --help >/dev/null
  fi
  "$prefix/venv/bin/python" -I -c 'import pikepdf, PIL, lxml, packaging; assert lxml.__version__ == "6.2.1"; assert packaging.__version__ == "26.4"; from PIL import features; assert pikepdf.__version__ == "10.18.3"; assert PIL.__version__ == "12.3.0"; assert features.check("littlecms2"); print("pikepdf",pikepdf.__version__,"Pillow",PIL.__version__,"Little CMS",features.version("littlecms2"))'
  "$prefix/venv/bin/python" -I -m pip --isolated check
  "$prefix/bin/omi-partial-preflight" --help >/dev/null
  "$prefix/bin/omi-callas-validator" --help >/dev/null
  printf '%s\n' "PRINT_PARTIAL_PREFLIGHT_BIN=$prefix/bin/omi-partial-preflight" "Optional, after licensed callas qualification: PRINT_PDFX_VALIDATOR_BIN=$prefix/bin/omi-callas-validator"
}
case "${1:-}" in
  --check) check; exit ;;
  --install) ;;
  *) echo "Usage: $0 --install | --check" >&2; exit 2 ;;
esac
test "$EUID" -eq 0 || { echo "Root required" >&2; exit 1; }
. /etc/os-release
test "$ID" = ubuntu && test "$VERSION_ID" = 24.04 || { echo "Ubuntu 24.04 required" >&2; exit 1; }
case "$(uname -m)" in x86_64|aarch64) ;; *) echo "Unsupported CPU architecture" >&2; exit 1 ;; esac
/usr/bin/python3 -I -c 'import sys; assert sys.version_info[:2] == (3,12) and sys.implementation.name == "cpython"'
# The source is intentionally never executed from a mutable web directory after install.
# Refuse to overwrite any existing prefix; upgrades need an explicit reviewed replacement.
for p in /opt /opt/omi-print; do
  if test -e "$p" || test -L "$p"; then
    test -d "$p" && test ! -L "$p" || die "$p must be a real directory, not a symlink"
    owner="$(stat -c %u "$p")"
    mode="$(stat -c %a "$p")"
    test "$owner" = 0 || die "$p must be root-owned (found uid=$owner)"
    test $(( 8#$mode & 022 )) -eq 0 || die "$p must not be group/other writable (found mode=$mode)"
  fi
done
install -d -o root -g root -m 0755 /opt/omi-print
test ! -e "$prefix" && test ! -L "$prefix" || { echo "Existing installation; run --check or plan explicit replacement" >&2; exit 1; }
# Dependency acquisition is tools-only; do not modify any worker settings or services.
apt-get update
apt-get install -y --no-install-recommends python3-venv
mkdir -m 0755 "$prefix"
trap 'rc=$?; printf "PDF/X preflight installation failed on line %s (exit %s); removing incomplete prefix\n" "$LINENO" "$rc" >&2; rm -rf -- "$prefix"; exit "$rc"' ERR
/usr/bin/python3 -m venv "$prefix/venv"
# All application wheel dependencies must match the reviewed lock.
install -m 0644 "$source_dir/pdfx-preflight-requirements.lock" "$prefix/requirements.lock"
"$prefix/venv/bin/python" -I -m pip --isolated install --disable-pip-version-check \
  --index-url https://pypi.org/simple --only-binary=:all: --require-hashes \
  -r "$prefix/requirements.lock"
"$prefix/venv/bin/python" -I -m pip --isolated freeze > "$prefix/installed-versions.txt"
install -d -m 0755 "$prefix/bin" "$prefix/lib"
install -m 0644 "$source_dir/partial-pdfx-preflight.py" "$prefix/lib/partial-pdfx-preflight.py"
install -m 0644 "$source_dir/callas-pdfx-validator.py" "$prefix/lib/callas-pdfx-validator.py"
install -m 0644 "$source_dir/press-separation-proof.py" "$prefix/lib/press-separation-proof.py"
cat > "$prefix/bin/omi-partial-preflight" <<'EOF'
#!/bin/sh
exec /opt/omi-print/preflight/venv/bin/python -I /opt/omi-print/preflight/lib/partial-pdfx-preflight.py "$@"
EOF
cat > "$prefix/bin/omi-callas-validator" <<'EOF'
#!/bin/sh
exec /usr/bin/python3 -I /opt/omi-print/preflight/lib/callas-pdfx-validator.py "$@"
EOF
cat > "$prefix/bin/omi-press-proof" <<'EOF'
#!/bin/sh
exec /opt/omi-print/preflight/venv/bin/python -I /opt/omi-print/preflight/lib/press-separation-proof.py "$@"
EOF
chmod 0755 "$prefix/bin/omi-partial-preflight" "$prefix/bin/omi-callas-validator" "$prefix/bin/omi-press-proof"
chmod -R go-w "$prefix"
check
trap - ERR
echo "Tools installed; no worker config changed and no service restarted."
