#!/usr/bin/env bash
# Run only from a reviewed checkout in a root terminal.
set -euo pipefail
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset PYTHONPATH PYTHONHOME PIP_INDEX_URL PIP_EXTRA_INDEX_URL PIP_TRUSTED_HOST PIP_CONFIG_FILE
prefix=/opt/omi-print/preflight
source_dir="$(cd -- "$(dirname -- "$0")" && pwd -P)"
check() {
  test -x "$prefix/bin/omi-partial-preflight"
  test -x "$prefix/bin/omi-callas-validator"
  "$prefix/venv/bin/python" -I -c 'import pikepdf, PIL; from PIL import features; assert pikepdf.__version__ == "10.18.3"; assert PIL.__version__ == "12.3.0"; assert features.check("littlecms2"); print("pikepdf",pikepdf.__version__,"Pillow",PIL.__version__,"Little CMS",features.version("littlecms2"))'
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
# The source is intentionally never executed from a mutable web directory after install.
# Refuse to overwrite any existing prefix; upgrades need an explicit reviewed replacement.
for p in /opt /opt/omi-print; do
  if test -e "$p" || test -L "$p"; then
    test -d "$p" && test ! -L "$p" && test "$(stat -c %u "$p")" = 0
    test $(( 8#$(stat -c %a "$p") & 022 )) -eq 0
  fi
done
install -d -o root -g root -m 0755 /opt/omi-print
test ! -e "$prefix" && test ! -L "$prefix" || { echo "Existing installation; run --check or plan explicit replacement" >&2; exit 1; }
# Dependency acquisition is tools-only; do not modify any worker settings or services.
apt-get update
apt-get install -y --no-install-recommends python3-venv
mkdir -m 0755 "$prefix"
trap 'rm -rf -- "$prefix"' ERR
/usr/bin/python3 -m venv "$prefix/venv"
# Exact direct dependencies; pip resolves transitive wheel dependencies from
# PyPI. The resolved versions are recorded; this is not a hash-locked build.
"$prefix/venv/bin/python" -I -m pip --isolated install --disable-pip-version-check \
  --index-url https://pypi.org/simple --only-binary=:all: \
  'pikepdf==10.18.3' 'Pillow==12.3.0'
"$prefix/venv/bin/python" -I -m pip --isolated freeze > "$prefix/installed-versions.txt"
install -d -m 0755 "$prefix/bin" "$prefix/lib"
install -m 0644 "$source_dir/partial-pdfx-preflight.py" "$prefix/lib/partial-pdfx-preflight.py"
install -m 0644 "$source_dir/callas-pdfx-validator.py" "$prefix/lib/callas-pdfx-validator.py"
cat > "$prefix/bin/omi-partial-preflight" <<'EOF'
#!/bin/sh
exec /opt/omi-print/preflight/venv/bin/python -I /opt/omi-print/preflight/lib/partial-pdfx-preflight.py "$@"
EOF
cat > "$prefix/bin/omi-callas-validator" <<'EOF'
#!/bin/sh
exec /usr/bin/python3 -I /opt/omi-print/preflight/lib/callas-pdfx-validator.py "$@"
EOF
chmod 0755 "$prefix/bin/omi-partial-preflight" "$prefix/bin/omi-callas-validator"
chmod -R go-w "$prefix"
check
trap - ERR
echo "Tools installed; no worker config changed and no service restarted."
