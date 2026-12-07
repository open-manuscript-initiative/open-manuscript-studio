"""Install one vendor browser in an isolated CI directory and record its actual version."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path


def fetch(url, destination):
    subprocess.run(["curl", "--fail", "--location", "--retry", "3", "--silent",
                    "--show-error", "--output", str(destination), url], check=True)


def metadata(url):
    path = root / "metadata.json"
    fetch(url, path)
    return json.loads(path.read_text())


def install_chrome(previous):
    base = "https://googlechromelabs.github.io/chrome-for-testing/"
    stable = metadata(base + "last-known-good-versions-with-downloads.json")["channels"]["Stable"]
    release = stable
    if previous:
        major = int(stable["version"].split(".")[0]) - 1
        release = metadata(base + "latest-versions-per-milestone-with-downloads.json")["milestones"][str(major)]
    url = next(item["url"] for item in release["downloads"]["chrome"] if item["platform"] == "linux64")
    archive = root / "chrome.zip"
    fetch(url, archive)
    subprocess.run(["unzip", "-qo", archive, "-d", root], check=True)
    return root / "chrome-linux64/chrome", release["version"]


def install_edge(previous):
    catalog = metadata("https://edgeupdates.microsoft.com/api/products?view=enterprise")
    releases = next(item["Releases"] for item in catalog if item["Product"] == "Stable")
    linux = [r for r in releases if r["Platform"] == "Linux" and r["Architecture"] == "x64"]
    versions = sorted(linux, key=lambda r: tuple(map(int, r["ProductVersion"].split("."))), reverse=True)
    major = int(versions[0]["ProductVersion"].split(".")[0]) - int(previous)
    release = next(r for r in versions if int(r["ProductVersion"].split(".")[0]) == major)
    deb = next(a for a in release["Artifacts"] if a["ArtifactName"] == "deb")
    archive = root / "edge.deb"
    fetch(deb["Location"], archive)
    with archive.open("rb") as stream:
        if deb["HashAlgorithm"] != "SHA256" or hashlib.file_digest(stream, "sha256").hexdigest() != deb["Hash"].lower():
            raise ValueError("Edge package digest mismatch")
    subprocess.run(["dpkg-deb", "-x", archive, root], check=True)
    return root / "opt/microsoft/msedge/msedge", release["ProductVersion"]


def install_firefox():
    version = metadata("https://product-details.mozilla.org/1.0/firefox_versions.json")["LATEST_FIREFOX_VERSION"]
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)+", version):
        raise ValueError("Invalid Firefox release")
    archive = root / "firefox.tar.xz"
    fetch(f"https://archive.mozilla.org/pub/firefox/releases/{version}/linux-x86_64/en-US/firefox-{version}.tar.xz", archive)
    subprocess.run(["tar", "-xf", archive, "-C", root], check=True)
    return root / "firefox/firefox", version


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=["chrome-current", "chrome-previous", "edge-current", "edge-previous", "firefox-current"])
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    root = args.directory.resolve()
    root.mkdir(exist_ok=True, parents=True)
    family, age = args.target.split("-")
    if family == "firefox":
        executable, version = install_firefox()
    else:
        executable, version = (install_edge if family == "edge" else install_chrome)(age == "previous")
    actual = subprocess.check_output([executable, "--version"], text=True).strip()
    if not re.search(r"(?<![\d.])" + re.escape(version) + r"(?![\d.])", actual):
        raise ValueError(f"Unexpected installed version: {actual} (wanted {version})")
    (root / "browser.json").write_text(json.dumps({"target": args.target, "version": version, "actual": actual}) + "\n")
    print(executable)
