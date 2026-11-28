#!/usr/bin/env python3
"""Install pinned, unmodified ECI profiles; no service/configuration changes."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

PROFILES = [
    ("FOGRA51", "pso-coated_v3.zip", "5c8ed32d40949c2e8b84a03642ca7aadc4e3f153237cf439d3cdddffffd4ed95",
     "PSOcoated_v3.icc", "c30ad2c01e8f93135ec7682c535e0a81bc2d177c301e196376c5f5838b5c8e86"),
    ("FOGRA52", "pso-uncoated_v3_fogra52.zip", "644cabd621faa6f92c81f5596cd60f8360a7cb520b0061454c8d17e6b94cf08a",
     "pso-uncoated_v3_FOGRA52/PSOuncoated_v3_FOGRA52.icc", "7c39f74fbede1e8c85f8fbb9df7d359aea638b9b68dd0854fdd3ba386e3a02c0"),
    ("FOGRA39", "eci_offset_2009.zip", "e4537702b825ef14c3eb930f68df0a73550220b832bdda4bd812dcf3fe966306",
     "ECI_Offset_2009/ISOcoated_v2_eci.icc", "128dc02f7246cc3807af0323695379f64151a8f27a587736acc59f8b6ce894b8"),
]
ROOT = Path("/opt/omi-print-profiles/eci-2015")

def digest(data):
    return hashlib.sha256(data).hexdigest()

def main():
    if sys.argv[1:] != ["--install"] or os.geteuid() != 0:
        raise SystemExit("Használat a ROOT terminálban: python3 prepare-press-profiles.py --install")
    os.umask(0o022)
    # Fail before writes for any existing untrusted path or profile mismatch.
    for directory in [ROOT.parent, ROOT, ROOT / "source"]:
        if directory.is_symlink() or (directory.exists() and
                (not directory.is_dir() or directory.stat().st_uid != 0)):
            raise SystemExit(f"Nem megfelelő célkönyvtár: {directory}")
    for _, _, _, member, expected in PROFILES:
        target = ROOT / Path(member).name
        if target.is_symlink() or (target.exists() and digest(target.read_bytes()) != expected):
            raise SystemExit(f"Eltérő meglévő profil: {target}")
    with tempfile.TemporaryDirectory(prefix="omi-eci-") as temporary:
        temporary = Path(temporary)
        prepared = []
        for condition, archive, expected_archive, member, expected_profile in PROFILES:
            print(f"Letöltés és ellenőrzés: {condition}", flush=True)
            downloaded = temporary / archive
            subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "15",
                "--max-time", "120", "--retry", "2",
                "https://eci.org/lib/exe/" + archive, "-o", str(downloaded)], check=True)
            if digest(downloaded.read_bytes()) != expected_archive:
                raise SystemExit(f"Eltérő ECI archívum: {archive}")
            with zipfile.ZipFile(downloaded) as bundle:
                data = bundle.read(member)  # Select one known member; never extract paths.
            if (digest(data) != expected_profile or len(data) < 132 or
                    int.from_bytes(data[:4], "big") != len(data) or
                    data[12:20] != b"prtrCMYK" or data[36:40] != b"acsp"):
                raise SystemExit(f"Hibás ICC profil: {condition}")
            prepared.append((condition, downloaded, member, data, expected_profile))
        (ROOT / "source").mkdir(parents=True, exist_ok=True, mode=0o755)
        for condition, downloaded, member, data, expected_profile in prepared:
            target = ROOT / Path(member).name
            target.write_bytes(data)
            target.chmod(0o644)
            # Retain the original ECI documentation and notices alongside profiles.
            shutil.copyfile(downloaded, ROOT / "source" / downloaded.name)
            (ROOT / "source" / downloaded.name).chmod(0o644)
            print(f"{condition}: OK  {expected_profile}")
        print("ICC színprofilok: OK")
        print("A szolgáltatás aktiválása külön lépés; aktív beállítás nem változott.")

if __name__ == "__main__":
    main()
