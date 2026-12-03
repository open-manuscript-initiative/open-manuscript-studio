#!/usr/bin/env bash
# Synthetic directories only; never invokes activation or modifies /opt.
set -Eeuo pipefail
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
script="$(cd -- "$(dirname -- "$0")" && pwd -P)/pdf-worker-deployment.sh"
mkdir -p "$tmp/prefix/lib" "$tmp/prefix/bin"
candidate="$tmp/candidate.py"
printf 'print("synthetic")\n' > "$candidate"
check() {
  local expected="$1" actual=0
  shift
  bash "$script" --compare-proof "$@" || actual=$?
  [[ "$actual" == "$expected" ]] || { echo "Expected $expected, got $actual"; exit 1; }
}
check 1 "$candidate" "$tmp/prefix"
cp -- "$candidate" "$tmp/prefix/lib/press-separation-proof.py"
printf '%s\n' '#!/bin/sh' 'exec /opt/omi-print/preflight/venv/bin/python -I /opt/omi-print/preflight/lib/press-separation-proof.py "$@"' > "$tmp/prefix/bin/omi-press-proof"
chmod 0755 "$tmp/prefix/bin/omi-press-proof"
check 0 "$candidate" "$tmp/prefix"
printf '# drift\n' >> "$tmp/prefix/lib/press-separation-proof.py"
check 1 "$candidate" "$tmp/prefix"
cp -- "$candidate" "$tmp/prefix/lib/press-separation-proof.py"
chmod 0644 "$tmp/prefix/bin/omi-press-proof"
check 1 "$candidate" "$tmp/prefix"
chmod 0755 "$tmp/prefix/bin/omi-press-proof"
printf '# drift\n' >> "$tmp/prefix/bin/omi-press-proof"
check 1 "$candidate" "$tmp/prefix"
rm -- "$tmp/prefix/lib/press-separation-proof.py"
ln -s "$candidate" "$tmp/prefix/lib/press-separation-proof.py"
check 1 "$candidate" "$tmp/prefix"
ln -s "$candidate" "$tmp/link.py"
check 2 "$tmp/link.py" "$tmp/prefix"
check 2 "$tmp/missing.py" "$tmp/prefix"
check 2 "$candidate" "$tmp/missing"
echo 'Proof deployment comparison tests passed; no service contacted.'
