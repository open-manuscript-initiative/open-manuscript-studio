#!/usr/bin/env bash
# Prepare optional print tools only. Does not activate or restart Studio services.
set -euo pipefail
umask 022

omi_prefix=/opt/omi-print
omi_gs_version=10.08.0
omi_gs_sha=c20492bc8ebb96c87fa2e52a0926e1cda8cde95d66145e018ac713fed5da38cf
omi_gs_dir="$omi_prefix/ghostscript-$omi_gs_version"
omi_python_dir="$omi_prefix/python-pypdf-7.2.0"
omi_pypdf_sha=5edb9b033dd55cecead9303370e6854c1a3b979669bde1c46024cde0228405b1

if [[ ${1:---check} == --check ]]; then
  for omi_binary in "$omi_gs_dir/bin/gs" "$omi_python_dir/bin/python"; do
    if [[ ! -x $omi_binary ]]; then printf 'HIÁNYZIK: %s\n' "$omi_binary"; exit 1; fi
  done
  omi_installed_version=$("$omi_gs_dir/bin/gs" --version)
  printf "Ghostscript: %s\n" "$omi_installed_version"
  [[ $omi_installed_version == "$omi_gs_version" ]] || exit 1
  "$omi_python_dir/bin/python" -I -c 'import sys,pypdf; print("Python:",sys.version.split()[0]); print("pypdf:",pypdf.__version__); assert pypdf.__version__=="7.2.0"; import PIL; from PIL import ImageCms,features; assert PIL.__version__=="12.3.0" and features.check("littlecms2"); print("Pillow:",PIL.__version__,"LittleCMS:",features.version("littlecms2"))'
  exit 0
fi
if [[ ${1:-} != --install || $# != 1 ]]; then printf 'Használat: bash %s --check | --install\n' "$0" >&2; exit 2; fi
if (( EUID != 0 )); then printf 'A telepítéshez a szerver ROOT terminálja szükséges.\n' >&2; exit 1; fi
if [[ ! -f /etc/os-release ]]; then printf 'Nem azonosítható az operációs rendszer.\n' >&2; exit 1; fi
# The operating-system release file is administrator owned.
. /etc/os-release
if [[ ${ID:-} != ubuntu || ${VERSION_ID:-} != 24.04 ]]; then printf 'Ez a telepítő Ubuntu 24.04-hez készült.\n' >&2; exit 1; fi
if [[ -L $omi_prefix || -L $omi_gs_dir || -L $omi_python_dir ]]; then printf 'A célkönyvtár nem lehet szimbolikus link.\n' >&2; exit 1; fi
for omi_directory in "$omi_prefix" "$omi_gs_dir" "$omi_python_dir"; do
  if [[ -e $omi_directory && ( ! -d $omi_directory || $(stat -c %u -- "$omi_directory") != 0 ) ]]; then
    printf 'A célkönyvtárnak root tulajdonú könyvtárnak kell lennie: %s\n' "$omi_directory" >&2; exit 1
  fi
done

exec 9>/run/lock/omi-print-tools-install.lock
if ! flock -n 9; then printf 'A nyomdai eszközök telepítése már fut.\n' >&2; exit 1; fi

omi_log=/var/log/omi-print-tools-install.log
install -o root -g root -m 0640 /dev/null "$omi_log"
omi_tmp=$(mktemp -d /var/tmp/omi-print-tools.XXXXXXXX)
omi_cleanup() {
  local omi_status=$?
  if (( omi_status != 0 )); then
    printf 'A telepítés leállt. Részletek: %s\n' "$omi_log" >&2
    tail -n 35 "$omi_log" >&2 || true
  fi
  rm -rf -- "$omi_tmp"
}
trap omi_cleanup EXIT

printf '1/4: Fordítóeszközök és Python virtuális környezet előkészítése…\n'
env DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l apt-get update >>"$omi_log" 2>&1
env DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l apt-get install -y --no-install-recommends \
  ca-certificates curl xz-utils build-essential pkg-config python3-venv \
  libfontconfig1-dev libfreetype6-dev zlib1g-dev >>"$omi_log" 2>&1
install -d -o root -g root -m 0755 "$omi_prefix"

printf '2/4: pypdf 7.2.0 és Pillow 12.3.0 telepítése külön Python-környezetbe…\n'
if [[ ! -x $omi_python_dir/bin/python ]]; then python3 -m venv "$omi_python_dir" >>"$omi_log" 2>&1; fi
printf 'pypdf==7.2.0 --hash=sha256:%s\n' "$omi_pypdf_sha" > "$omi_tmp/requirements.txt"
# CPython 3.12 Ubuntu x86_64 / arm64 wheels; same pins as pdfx-preflight-requirements.lock.
cat >> "$omi_tmp/requirements.txt" <<'REQ'
Pillow==12.3.0 \
    --hash=sha256:78cb2c6865a35ab8ff8b75fd122f6033b92a62c82801110e48ddd6c936a45d91 \
    --hash=sha256:d9c7f76c0673154f044e9d78c8655fb4213f6ca31a836df48b40fe5d187717b9
REQ
"$omi_python_dir/bin/python" -I -m pip --isolated install --index-url https://pypi.org/simple \
  --disable-pip-version-check --no-cache-dir --only-binary=:all: --no-deps --require-hashes \
  -r "$omi_tmp/requirements.txt" >>"$omi_log" 2>&1

printf '3/4: Ghostscript %s előkészítése; az első fordítás több percig tarthat…\n' "$omi_gs_version"
if [[ -x $omi_gs_dir/bin/gs && $("$omi_gs_dir/bin/gs" --version) == "$omi_gs_version" ]]; then
  printf 'A megfelelő Ghostscript már telepítve van.\n'
elif [[ -e $omi_gs_dir ]]; then
  printf 'A meglévő Ghostscript-könyvtár hiányos vagy más verziót tartalmaz: %s\n' "$omi_gs_dir" >&2; exit 1
else
  curl --fail --location --proto '=https' --tlsv1.2 --retry 2 \
    https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/gs10080/ghostscript-10.08.0.tar.xz \
    -o "$omi_tmp/source.tar.xz" >>"$omi_log" 2>&1
  printf '%s  %s\n' "$omi_gs_sha" "$omi_tmp/source.tar.xz" | sha256sum --check --status
  tar --extract --xz --file "$omi_tmp/source.tar.xz" --directory "$omi_tmp" --no-same-owner
  (
    cd "$omi_tmp/ghostscript-$omi_gs_version"
    ./configure --prefix="$omi_gs_dir" --without-x --disable-cups --disable-gtk
    nice -n 10 make -j1
    make DESTDIR="$omi_tmp/stage" install
  ) >>"$omi_log" 2>&1
  [[ $("$omi_tmp/stage$omi_gs_dir/bin/gs" --version) == "$omi_gs_version" ]]
  mv -- "$omi_tmp/stage$omi_gs_dir" "$omi_gs_dir"
  printf '%s\n' "$omi_gs_sha" > "$omi_gs_dir/OMI-SOURCE-SHA256"
fi

printf '4/4: PDF-eszközpróba…\n'
"$omi_gs_dir/bin/gs" -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=pdfwrite \
  "-sOutputFile=$omi_tmp/probe.pdf" -c '/Identity-H /CMap findresource pop /Identity-V /CMap findresource pop /Helvetica findfont 12 scalefont setfont 30 100 moveto (OMI print tools OK) show showpage' >>"$omi_log" 2>&1
"$omi_python_dir/bin/python" -I -c \
  'import sys,pypdf,PIL; from PIL import ImageCms,features; assert PIL.__version__=="12.3.0" and features.check("littlecms2"); r=pypdf.PdfReader(sys.argv[1]); assert len(r.pages)==1; assert "OMI print tools OK" in r.pages[0].extract_text(); print("PDF eszközpróba: OK"); print("pypdf:",pypdf.__version__)' \
  "$omi_tmp/probe.pdf"
"$omi_gs_dir/bin/gs" --version
printf '\nAz eszközök elkészültek. A nyomdai szolgáltatás aktiválása külön lépés.\nPRINT_GHOSTSCRIPT_BIN=%s\nPRINT_PYTHON_BIN=%s\n' \
  "$omi_gs_dir/bin/gs" "$omi_python_dir/bin/python"
