#!/usr/bin/python3
"""Check-only callas pdfToolbox CLI bridge for the OMI worker.
Requires an administrator-approved, version-specific full validation profile.
Never treats a conversion, fixup, partial check or warning as ISO success.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

CONFIG = Path("/etc/omi-pdf-worker/callas-validator.json")
PDF_LIMIT = 64 * 1024 * 1024
REPORT_LIMIT = 16 * 1024 * 1024


def digest(path, limit):
    h = hashlib.sha256()
    size = 0
    with path.open("rb") as stream:
        while chunk := stream.read(256 * 1024):
            size += len(chunk)
            if size > limit:
                raise ValueError("file size")
            h.update(chunk)
    if not size:
        raise ValueError("empty file")
    return h.hexdigest()


def trusted_file(path):
    if not path.is_absolute():
        raise ValueError("absolute path required")
    # Refuse symlinks or writable ancestors, including a writable installation
    # directory. Configuration and vendor assets are managed by the operator.
    for p in (path, *path.parents):
        st = p.lstat()
        if st.st_uid != 0 or st.st_mode & 0o022 or stat.S_ISLNK(st.st_mode):
            raise ValueError("untrusted path")
    if not path.is_file():
        raise ValueError("not a file")
    return path


def pin(entry, limit):
    if set(entry) != {"path", "sha256"} or not re.fullmatch(r"[a-f0-9]{64}", entry["sha256"]):
        raise ValueError("invalid pin")
    path = trusted_file(Path(entry["path"]))
    if digest(path, limit) != entry["sha256"]:
        raise ValueError("pin mismatch")
    return path


def load_config(standard):
    config = trusted_file(CONFIG)
    if config.stat().st_size > 8192:
        raise ValueError("config size")
    cfg = json.loads(config.read_text(encoding="utf-8"))
    if set(cfg) != {"binary", "version", "profiles"}:
        raise ValueError("configuration")
    binary = pin(cfg["binary"], 512 * 1024 * 1024)
    if not os.access(binary, os.X_OK):
        raise ValueError("not executable")
    version = cfg["version"]
    if not isinstance(version, str) or not re.fullmatch(r"[A-Za-z0-9 ._()+/-]{1,100}", version):
        raise ValueError("version")
    entry = cfg["profiles"][standard]
    edition = {"pdfx-4": "ISO 15930-7 PDF/X-4", "pdfx-1a": "ISO 15930-1 PDF/X-1a:2001"}[standard]
    if set(entry) != {"path", "sha256", "edition", "qualified"} or entry["edition"] != edition or entry["qualified"] is not True:
        raise ValueError("profile not qualified for exact target")
    profile = pin({k: entry[k] for k in ("path", "sha256")}, 32 * 1024 * 1024)
    if profile.suffix.lower() != ".kfpx":
        raise ValueError("invalid profile extension")
    return binary, profile, version


def validate(binary, profile, version, standard, pdf, report):
    before = digest(pdf, PDF_LIMIT)
    env = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
    with tempfile.TemporaryDirectory(prefix="callas-", dir=report.parent.resolve()) as temp:
        job = Path(temp)
        # Work on a private copy. Refuse changes to that copy AND to original.
        source = job / "input.pdf"
        shutil.copyfile(pdf, source)
        source.chmod(0o400)
        if digest(source, PDF_LIMIT) != before:
            raise ValueError("copy mismatch")
        with (job / "version.txt").open("wb") as out:
            result = subprocess.run([str(binary), "--version"], cwd=job, env=env,
                                    stdout=out, stderr=subprocess.DEVNULL, timeout=10)
        version_file = job / "version.txt"
        if result.returncode or version_file.stat().st_size > 4096:
            raise ValueError("version command")
        # Require exact approved version banner, with whitespace normalized.
        actual = " ".join(version_file.read_text(encoding="utf-8").split())
        if actual != version:
            raise ValueError("version mismatch")
        # Request a named XML report even on a clean result.
        # Only vendor code 0 means no hits and no fixups. 1/2/3 and 5-8
        # are intentionally not accepted, although CLI processing succeeded.
        result = subprocess.run([str(binary), "--report=XML,ALWAYS,NONE,PATH=" + str(job / "input.xml"),
                                 str(profile), str(source)],
                                cwd=job, env=env, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=100)
        if result.returncode != 0:
            raise ValueError("preflight not clean")
        xml = job / "input.xml"
        if xml.is_symlink() or not xml.is_file() or not 0 < xml.stat().st_size <= REPORT_LIMIT:
            raise ValueError("missing report")
        data = xml.read_bytes()
        if b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
            raise ValueError("unsafe report")
        ET.fromstring(data)
        # The documented profile return code is the verdict. XML parsing only
        # verifies report presence/well-formedness, not a guessed vendor schema.
        if digest(source, PDF_LIMIT) != before or digest(pdf, PDF_LIMIT) != before:
            raise ValueError("PDF modified")
        if any(p.suffix.lower() == ".pdf" and p != source for p in job.iterdir()):
            raise ValueError("unexpected PDF output")
        fd = os.open(report, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            json.dump({"valid": True, "standard": standard, "sha256": before,
                       "name": "callas pdfToolbox CLI", "version": version}, out)
            out.write("\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("standard", choices=("pdfx-4", "pdfx-1a"))
    parser.add_argument("pdf", type=Path)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    try:
        if args.pdf.resolve() == args.report.resolve():
            raise ValueError("same input/output")
        binary, profile, version = load_config(args.standard)
        validate(binary, profile, version, args.standard, args.pdf.resolve(), args.report.absolute())
    except Exception:
        print("Independent callas PDF/X validation failed or is unavailable.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
