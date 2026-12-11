#!/usr/bin/env python3
"""Stage and exercise an unsigned, isolated Node workstation review candidate.

This is a CI/operator build tool, not a Studio installer or update channel.
Only fixed, repository-pinned official Node archives are accepted.
"""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import queue
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile
import threading
import time
import urllib.request
import zipfile

PIN_FILE = Path(__file__).resolve().parents[1] / "local-typesetter" / "node-runtime-pins.json"
MAX_ARCHIVE = 128 * 1024 * 1024
MAX_NODE = 256 * 1024 * 1024
MAX_MODULE = 64 * 1024 * 1024
MAX_LICENSE = 2 * 1024 * 1024
TARGETS = {
    "linux-x64": ("linux", "x64", "linux-x64"),
    "windows-x64": ("win32", "x64", "win-x64"),
    "macos-arm64": ("darwin", "arm64", "darwin-arm64"),
    "macos-x64": ("darwin", "x64", "darwin-x64"),
}
FORMAT = "omi-workstation-runtime-candidate/1"
ORIGIN = "https://studio.example.test"
CHUNK = 64 * 1024


def load_pin(target):
    pins = json.loads(PIN_FILE.read_text(encoding="utf-8"))
    version = pins["version"]
    if not re.fullmatch(r"24\.\d+\.\d+", version) or set(pins["targets"]) != set(TARGETS):
        raise ValueError("Unexpected Node release pin set.")
    suffix = TARGETS[target][2]
    base = f"node-v{version}-{suffix}"
    item = pins["targets"][target]
    archive = base + (".zip" if target.startswith("windows-") else ".tar.xz")
    if item["archive"] != archive or not re.fullmatch(r"[a-f0-9]{64}", item["sha256"]):
        raise ValueError("Invalid official Node archive pin.")
    return version, base, archive, item["sha256"]


def check_sha(source):
    if not re.fullmatch(r"[a-f0-9]{40}", source):
        raise ValueError("Expected exact reviewed source commit SHA.")


def regular_size(path, maximum):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or not 1 <= info.st_size <= maximum:
        raise ValueError("File is not a bounded regular file.")
    return info.st_size


def hash_file(path, maximum):
    size = regular_size(path, maximum)
    digest = hashlib.sha256()
    count = 0
    with path.open("rb") as stream:
        while chunk := stream.read(CHUNK):
            count += len(chunk)
            if count > size:
                raise ValueError("File changed during hashing.")
            digest.update(chunk)
    if count != size:
        raise ValueError("File changed during hashing.")
    return {"bytes": size, "sha256": digest.hexdigest()}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("Unexpected redirect from pinned release origin.")


def fetch_archive(version, name, expected, destination):
    # No arbitrary download URLs, credentials or floating 'latest' channel.
    url = f"https://nodejs.org/dist/v{version}/{name}"
    opener = urllib.request.build_opener(NoRedirect())
    deadline = time.monotonic() + 180
    request = urllib.request.Request(url, headers={"User-Agent": "OMI-runtime-candidate/1"})
    with opener.open(request, timeout=30) as response, destination.open("xb") as output:
        size = 0
        while chunk := response.read(CHUNK):
            size += len(chunk)
            if size > MAX_ARCHIVE or time.monotonic() > deadline:
                raise ValueError("Official archive exceeded candidate bounds.")
            output.write(chunk)
    if hash_file(destination, MAX_ARCHIVE)["sha256"] != expected:
        raise ValueError("Official Node archive hash mismatch.")


def copy_member(stream, destination, declared, maximum):
    if not 1 <= declared <= maximum:
        raise ValueError("Archive member exceeds candidate bounds.")
    count = 0
    with destination.open("xb") as output:
        while chunk := stream.read(CHUNK):
            count += len(chunk)
            if count > declared:
                raise ValueError("Archive member exceeds declared size.")
            output.write(chunk)
    if count != declared:
        raise ValueError("Archive member size mismatch.")


def extract_fixed(archive, base, output, windows):
    # Never extractall: copy only two exact, unique regular members.
    runtime = "node.exe" if windows else "node"
    selected = {
        f"{base}/" + ("node.exe" if windows else "bin/node"): (runtime, MAX_NODE),
        f"{base}/LICENSE": ("LICENSE.node", MAX_LICENSE),
    }
    if windows:
        with zipfile.ZipFile(archive) as source:
            entries = source.infolist()
            for name, (destination, maximum) in selected.items():
                matches = [item for item in entries if item.filename == name]
                if len(matches) != 1:
                    raise ValueError("Missing or duplicate required Node member.")
                item = matches[0]
                mode = stat.S_IFMT(item.external_attr >> 16)
                if item.is_dir() or mode not in (0, stat.S_IFREG):
                    raise ValueError("Required Node member is not regular.")
                with source.open(item) as stream:
                    copy_member(stream, output / destination, item.file_size, maximum)
    else:
        with tarfile.open(archive, "r:xz") as source:
            entries = source.getmembers()
            for name, (destination, maximum) in selected.items():
                matches = [item for item in entries if item.name == name]
                if len(matches) != 1 or not matches[0].isfile():
                    raise ValueError("Missing, duplicate or linked required Node member.")
                item = matches[0]
                with source.extractfile(item) as stream:
                    copy_member(stream, output / destination, item.size, maximum)
        (output / runtime).chmod(0o700)
    return runtime


def stage(target, module, output, source_sha, archive=None):
    check_sha(source_sha)
    version, base, name, expected = load_pin(target)
    module_info = hash_file(module, MAX_MODULE)
    if output.exists() or output.is_symlink():
        raise FileExistsError("Candidate output already exists.")
    with tempfile.TemporaryDirectory(prefix="omi-node-archive-") as directory:
        # Copy even a supplied offline archive to an owned staging file so the
        # exact checked bytes are the ones subsequently parsed.
        local = Path(directory) / name
        if archive is None:
            fetch_archive(version, name, expected, local)
        else:
            regular_size(archive, MAX_ARCHIVE)
            with archive.open("rb") as stream:
                copy_member(stream, local, regular_size(archive, MAX_ARCHIVE), MAX_ARCHIVE)
        if hash_file(local, MAX_ARCHIVE)["sha256"] != expected:
            raise ValueError("Official Node archive hash mismatch.")
        output.mkdir(mode=0o700)
        try:
            runtime = extract_fixed(local, base, output, target.startswith("windows-"))
            with module.open("rb") as stream:
                copy_member(stream, output / "workstation.mjs", module_info["bytes"], MAX_MODULE)
            if hash_file(output / "workstation.mjs", MAX_MODULE) != module_info:
                raise ValueError("Worker module changed during staging.")
            files = {runtime: hash_file(output / runtime, MAX_NODE),
                     "LICENSE.node": hash_file(output / "LICENSE.node", MAX_LICENSE),
                     "workstation.mjs": module_info}
            manifest = {
                "format": FORMAT, "approval": "pending", "sourceSha": source_sha,
                "target": target, "nodeVersion": version,
                "vendorArchive": {"name": name, "sha256": expected,
                                  "url": f"https://nodejs.org/dist/v{version}/{name}",
                                  "signatureVerified": False},
                "files": files, "bundledOperations": ["workstation-bootstrap"],
                "distributionReady": False,
            }
            with (output / "manifest.json").open("x", encoding="utf-8", newline="\n") as handle:
                json.dump(manifest, handle, indent=2)
                handle.write("\n")
        except BaseException:
            shutil.rmtree(output)
            raise
    return manifest


def verify_staged(directory, target, source_sha):
    # Integrity check for a candidate just staged in an owned CI workspace.
    # This unsigned manifest is NOT authority to execute downloaded packages.
    check_sha(source_sha)
    version, _, archive, expected = load_pin(target)
    regular_size(directory / "manifest.json", 64 * 1024)
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    runtime = "node.exe" if target.startswith("windows-") else "node"
    limits = {runtime: MAX_NODE, "LICENSE.node": MAX_LICENSE, "workstation.mjs": MAX_MODULE}
    if (manifest.get("format") != FORMAT or manifest.get("target") != target
            or manifest.get("sourceSha") != source_sha or manifest.get("nodeVersion") != version
            or manifest.get("approval") != "pending" or manifest.get("distributionReady") is not False
            or manifest.get("vendorArchive") != {"name": archive, "sha256": expected,
                "url": f"https://nodejs.org/dist/v{version}/{archive}", "signatureVerified": False}
            or manifest.get("bundledOperations") != ["workstation-bootstrap"]
            or set(manifest.get("files", {})) != set(limits)
            or {file.name for file in directory.iterdir()} != set(limits) | {"manifest.json"}):
        raise ValueError("Candidate metadata or fixed file set mismatch.")
    for name, limit in limits.items():
        if hash_file(directory / name, limit) != manifest["files"][name]:
            raise ValueError("Candidate file hash mismatch.")
    return manifest, directory / runtime


def local_environment():
    allowed = {"PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "WINDIR", "TMP", "TEMP", "TMPDIR",
               "APPDATA", "LOCALAPPDATA", "LANG", "LC_ALL", "PATHEXT"}
    return {key: value for key, value in os.environ.items() if key.upper() in allowed}


def readiness_reader(stream, result):
    total = 0
    while line := stream.readline(4097):
        total += len(line)
        if total > 4096:
            result.put(None)
            return
        match = re.fullmatch(rb"Session pairing code: ([a-f0-9]{64})\r?\n", line)
        if match:
            result.put(match[1].decode("ascii"))
            # Drain without logging secrets.
            while stream.read(CHUNK):
                pass
            return
    result.put(None)


def get_capability(headers):
    connection = http.client.HTTPConnection("127.0.0.1", 43871, timeout=3)
    try:
        connection.request("GET", "/capability", headers=headers)
        response = connection.getresponse()
        body = response.read(4097)
        if len(body) > 4096:
            raise ValueError("Capability response exceeded limit.")
        return response.status, body
    finally:
        connection.close()


def smoke(directory, target, source_sha):
    manifest, node = verify_staged(directory, target, source_sha)
    env = local_environment()
    identity = subprocess.run(
        [str(node.resolve()), "-p", "JSON.stringify([process.version,process.platform,process.arch])"],
        cwd=directory, env=env, capture_output=True, timeout=10, check=True,
    )
    os_name, arch, _ = TARGETS[target]
    if json.loads(identity.stdout) != ["v" + manifest["nodeVersion"], os_name, arch]:
        raise ValueError("Runtime did not report the expected exact version and architecture.")
    # Run the actual staged binary and module, not runner Node or a mock.
    child = subprocess.Popen(
        [str(node.resolve()), str((directory / "workstation.mjs").resolve()), ORIGIN],
        cwd=directory, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    try:
        result = queue.Queue(maxsize=1)
        reader = threading.Thread(target=readiness_reader, args=(child.stdout, result), daemon=True)
        reader.start()
        try:
            code = result.get(timeout=15)
        except queue.Empty as exc:
            raise ValueError("Workstation startup deadline exceeded.") from exc
        if not code or child.poll() is not None:
            raise ValueError("Workstation did not bind and report readiness.")
        bearer = "Bearer " + code
        if get_capability({"Origin": ORIGIN})[0] != 401:
            raise ValueError("Unauthenticated workstation request was not rejected.")
        if get_capability({"Origin": "https://other.example.test", "Authorization": bearer})[0] != 403:
            raise ValueError("Unapproved workstation origin was not rejected.")
        if get_capability({"Origin": ORIGIN, "Authorization": bearer}) != (200, b"omi-workstation-pdf/1"):
            raise ValueError("Authenticated local workstation handshake failed.")
    finally:
        if child.poll() is None:
            child.kill()
        child.wait(timeout=10)
        child.stdout.close()
    return {"format": "omi-workstation-bootstrap-smoke/1", "sourceSha": source_sha,
            "target": target, "nodeVersion": manifest["nodeVersion"],
            "manifestSha256": hash_file(directory / "manifest.json", 64 * 1024)["sha256"],
            "exactRuntimeIdentity": "passed", "authenticatedLoopback": "passed",
            "unauthorizedOriginAndToken": "rejected", "ownedProcessReaped": True,
            "publicationOutputTested": False, "distributionReady": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    prepare = sub.add_parser("stage")
    prepare.add_argument("target", choices=TARGETS)
    prepare.add_argument("module", type=Path)
    prepare.add_argument("output", type=Path)
    prepare.add_argument("source_sha")
    prepare.add_argument("--archive", type=Path)
    check = sub.add_parser("smoke")
    check.add_argument("target", choices=TARGETS)
    check.add_argument("directory", type=Path)
    check.add_argument("source_sha")
    check.add_argument("receipt", type=Path)
    args = parser.parse_args()
    if args.command == "stage":
        stage(args.target, args.module, args.output, args.source_sha, args.archive)
        print("Unsigned workstation bootstrap candidate staged; review pending.")
    else:
        if args.receipt.exists() or args.receipt.is_symlink():
            raise FileExistsError("Smoke receipt already exists.")
        receipt = smoke(args.directory, args.target, args.source_sha)
        with args.receipt.open("x", encoding="utf-8", newline="\n") as handle:
            json.dump(receipt, handle, indent=2)
            handle.write("\n")
        print("Native bootstrap smoke passed; no publication or distribution approval.")


if __name__ == "__main__":
    main()
