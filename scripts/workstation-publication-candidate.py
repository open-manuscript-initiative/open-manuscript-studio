#!/usr/bin/env python3
"""Exercise the actual staged workstation with candidate npm tools and Chromium.

Only isolated, locally staged CI candidates and synthetic documents are used.
This is not a distributable installer, signature verifier or update mechanism.
"""
import argparse
import hashlib
import http.client
import importlib.util
import json
from pathlib import Path
import queue
import re
import shutil
import subprocess
import threading

SPEC = importlib.util.spec_from_file_location(
    "runtime_candidate", Path(__file__).with_name("workstation-runtime-candidate.py"))
runtime = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runtime)

MAX_LOCK = 32 * 1024 * 1024
MAX_BROWSER = 512 * 1024 * 1024
MAX_PDF = 8 * 1024 * 1024
MAX_JSON = 4 * 1024 * 1024
FORMAT = "omi-workstation-publication-candidate/1"
FIRST = "OMI local first page specimen"
SECOND = "OMI local second page specimen"
HTML = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<style>@page {{ size: A5; margin: 15mm; }}
body {{ margin: 0; font-family: serif; }}
section + section {{ break-before: page; }}</style></head><body>
<section><p>{FIRST}</p><p><a href="https://doi.org/10.1234/omi-test">Synthetic DOI</a></p></section>
<section><p>{SECOND}</p></section></body></html>"""
# Follows the Article Authoring front structure of Studio's renderJatsArticle.
JATS = b"""<?xml version="1.0" encoding="UTF-8"?>
<article article-type="research-article" dtd-version="1.4" xml:lang="en"
 xmlns:mml="http://www.w3.org/1998/Math/MathML"
 xmlns:xlink="http://www.w3.org/1999/xlink"
 xmlns:ali="http://www.niso.org/schemas/ali/1.0/">
<front><article-meta>
<title-group><article-title>Local publication specimen</article-title></title-group>
<contrib-group content-type="authors"><contrib contrib-type="author"><name name-style="western"><surname>Scholar</surname><given-names>Ada</given-names></name></contrib></contrib-group>
<content-language>en</content-language><permissions/>
<abstract><p>A synthetic local validation specimen.</p></abstract>
</article-meta></front>
<body><sec><title>Introduction</title><p>Local validation only.</p></sec></body>
</article>"""


def require(condition, message):
    if not condition:
        raise ValueError(message)


def write_json(path, value):
    with path.open("x", encoding="utf-8", newline="\n") as handle:
        json.dump(value, handle, indent=2)
        handle.write("\n")


def inputs(bootstrap, dependencies, target, source_sha):
    manifest, node = runtime.verify_staged(bootstrap, target, source_sha)
    limits = {node.name: runtime.MAX_NODE, "LICENSE.node": runtime.MAX_LICENSE,
              "workstation.mjs": runtime.MAX_MODULE,
              "package.json": MAX_LOCK, "package-lock.json": MAX_LOCK}
    sources = {name: bootstrap / name if name in manifest["files"] else dependencies / name
               for name in limits}
    files = {name: runtime.hash_file(path, limits[name]) for name, path in sources.items()}
    for name in manifest["files"]:
        require(files[name] == manifest["files"][name], "Bootstrap identity changed.")
    return node.name, limits, sources, {
        "format": FORMAT, "approval": "pending", "distributionReady": False,
        "sourceSha": source_sha, "target": target, "nodeVersion": manifest["nodeVersion"],
        "bootstrapManifestSha256": runtime.hash_file(
            bootstrap / "manifest.json", 64 * 1024)["sha256"],
        "files": files, "chromiumBundled": False, "nativePdfToolsBundled": False,
    }


def stage(bootstrap, dependencies, output, target, source_sha):
    node, limits, sources, manifest = inputs(bootstrap, dependencies, target, source_sha)
    output.mkdir(mode=0o700)
    try:
        for name, source in sources.items():
            with source.open("rb") as stream:
                runtime.copy_member(stream, output / name, manifest["files"][name]["bytes"], limits[name])
            require(runtime.hash_file(output / name, limits[name]) == manifest["files"][name],
                    "Candidate input changed during copying.")
        if target != "windows-x64":
            (output / node).chmod(0o700)
        write_json(output / "publication-manifest.json", manifest)
    except BaseException:
        shutil.rmtree(output)
        raise
    return manifest


def verify_candidate(bootstrap, dependencies, directory, target, source_sha):
    node, limits, _, expected = inputs(bootstrap, dependencies, target, source_sha)
    manifest_path = directory / "publication-manifest.json"
    runtime.regular_size(manifest_path, 64 * 1024)
    require(json.loads(manifest_path.read_text(encoding="utf-8")) == expected,
            "Publication candidate manifest mismatch.")
    require({item.name for item in directory.iterdir()} ==
            set(limits) | {"publication-manifest.json", "node_modules", "sbom.cdx.json"},
            "Unexpected publication candidate file set.")
    for name, limit in limits.items():
        require(runtime.hash_file(directory / name, limit) == expected["files"][name],
                "Publication candidate file changed after staging.")
    modules = directory / "node_modules"
    require(modules.is_dir() and not modules.is_symlink(), "Missing installed candidate dependencies.")
    return expected, directory / node


def request(path, headers, body=None, media=None, limit=MAX_JSON, timeout=30):
    headers = dict(headers)
    headers["Connection"] = "close"
    if body is not None:
        headers["Content-Type"] = media
        headers["Content-Length"] = str(len(body))
    connection = http.client.HTTPConnection("127.0.0.1", 43871, timeout=timeout)
    try:
        connection.request("POST" if body is not None else "GET", path, body=body, headers=headers)
        response = connection.getresponse()
        data = response.read(limit + 1)
        require(len(data) <= limit, "Local smoke response exceeded bounds.")
        return response.status, {key.lower(): value for key, value in response.getheaders()}, data
    finally:
        connection.close()


def successful(response, media):
    status, headers, body = response
    require(status == 200 and headers.get("content-type", "").split(";")[0] == media,
            f"Local {media} request failed (HTTP {status}).")
    return headers, body


def validate_jats(headers, xml, valid, diagnostic=None):
    _, data = successful(request("/validate/jats", headers, xml, "application/xml"), "application/json")
    result = json.loads(data)
    require(result["version"] == "1.4" and result["tagSet"] == "articleauthoring" and
            result["schemaVariant"] == "MathML3" and result["schemaPackage"] == "@jats4r/dtds@0.0.10" and
            result["engine"] == "libxml2-wasm@0.7.2" and
            result["xmlSha256"] == hashlib.sha256(xml).hexdigest() and result["valid"] is valid,
            "Local JATS validation receipt does not match the specimen.")
    if diagnostic:
        require(any(item.get("code") == diagnostic for item in result["diagnostics"]),
                "Expected JATS rejection diagnostic is missing.")
    else:
        require(not result["diagnostics"], "Valid JATS specimen produced diagnostics.")
    return result["xmlSha256"]


def verify_pdf_pages(headers, pdf):
    _, data = successful(request("/inspect/pdf-pages", headers, pdf, "application/pdf"), "application/json")
    pages = json.loads(data)
    require(pages["pageCount"] == 2 and len(pages["pages"]) == 2 and
            FIRST in pages["pages"][0] and SECOND in pages["pages"][1],
            "Rendered PDF does not preserve the synthetic two-page layout.")
    _, extracted = successful(request("/slice/pdf?firstPage=2&lastPage=2", headers, pdf,
                                       "application/pdf", limit=MAX_PDF), "application/pdf")
    require(extracted.startswith(b"%PDF-"), "Extracted artifact is not a PDF.")
    _, data = successful(request("/inspect/pdf-pages", headers, extracted,
                                  "application/pdf"), "application/json")
    page = json.loads(data)
    require(page["pageCount"] == 1 and len(page["pages"]) == 1 and
            SECOND in page["pages"][0] and FIRST not in page["pages"][0],
            "Local extraction returned the wrong physical page.")
    _, data = successful(request("/import/pdf?fileName=specimen.pdf", headers, pdf,
                                  "application/pdf", timeout=150), "application/json")
    imported = json.loads(data)["result"]
    require(imported["source"]["pageCount"] == 2 and
            any(SECOND in block.get("text", "") for block in imported["blocks"]),
            "Local import did not reconstruct the specimen.")
    return {"pdfPageInspection": "passed", "pdfPageExtraction": "passed",
            "pdfImport": "passed", "physicalPageCount": 2,
            "extractedPdfSha256": hashlib.sha256(extracted).hexdigest()}


def smoke(bootstrap, dependencies, directory, target, source_sha, browser_info, evidence):
    manifest, node = verify_candidate(bootstrap, dependencies, directory, target, source_sha)
    # Bind this test to the exact candidate dependency review, not merely the
    # fact that npm completed. The npm inventory is still unsigned evidence.
    evidence_file = evidence / "manifest.json"
    runtime.regular_size(evidence_file, 64 * 1024)
    dep = json.loads(evidence_file.read_text(encoding="utf-8"))
    os_name, arch, _ = runtime.TARGETS[target]
    require(dep["sourceSha"] == source_sha and dep["platform"] == os_name and
            dep["architecture"] == arch and dep["approval"] == "pending" and
            dep["node"] == "v" + manifest["nodeVersion"] and
            dep["files"]["package.json"] == manifest["files"]["package.json"] and
            dep["files"]["package-lock.json"] == manifest["files"]["package-lock.json"],
            "Dependency evidence does not match the staged candidate.")
    runtime.regular_size(browser_info, 16 * 1024)
    browser = json.loads(browser_info.read_text(encoding="utf-8"))
    executable = Path(browser["executable"])
    require(executable.is_absolute() and re.fullmatch(r"\d+(?:\.\d+){2,3}", browser["version"]) and
            re.fullmatch(r"\d+\.\d+\.\d+", browser["playwrightVersion"]),
            "Invalid locked Playwright browser identity.")
    browser_hash = runtime.hash_file(executable.resolve(strict=True), MAX_BROWSER)
    cli = (directory / "node_modules/@vivliostyle/cli/dist/cli.js").resolve(strict=True)
    require(cli.is_relative_to(directory.resolve()) and cli.is_file(), "Local renderer CLI entry missing.")
    env = runtime.local_environment()
    env.update({"VIVLIOSTYLE_CLI_JS": str(cli),
                "VIVLIOSTYLE_EXECUTABLE_BROWSER": str(executable),
                "VIVLIOSTYLE_TIMEOUT_SECONDS": "120"})
    child = subprocess.Popen(
        [str(node.resolve()), str((directory / "workstation.mjs").resolve()), runtime.ORIGIN],
        cwd=directory, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    try:
        result = queue.Queue(maxsize=1)
        reader = threading.Thread(target=runtime.readiness_reader, args=(child.stdout, result), daemon=True)
        reader.start()
        try:
            code = result.get(timeout=15)
        except queue.Empty as exc:
            raise ValueError("Publication workstation startup timed out.") from exc
        require(code and child.poll() is None, "Publication workstation did not start.")
        headers = {"Origin": runtime.ORIGIN, "Authorization": "Bearer " + code}
        require(runtime.get_capability(headers) == (200, b"omi-workstation-pdf/1"),
                "Publication workstation handshake failed.")
        valid_sha = validate_jats(headers, JATS, True)
        invalid_sha = validate_jats(headers, JATS.replace(b"article-title", b"invalid-title"), False,
                                    "dtd-validity-error")
        unsafe_sha = validate_jats(headers, b'<!DOCTYPE article [<!ENTITY x "test">]><article>&x;</article>',
                                   False, "unsafe-xml")
        html_job = json.dumps({"html": HTML}).encode("utf-8")
        metadata, pdf = successful(request("/render/pdf", headers, html_job, "application/json",
                                           limit=MAX_PDF, timeout=160), "application/pdf")
        require(pdf.startswith(b"%PDF-") and metadata.get("x-omi-pdf-renderer") == "vivliostyle-cli" and
                metadata.get("x-omi-pdf-renderer-version") == "11.0.4",
                "Local renderer output or version is invalid.")
        # An active/remote resource must be rejected before rendering.
        rejected = json.dumps({"html": '<img src="https://invalid.example.test/private.png">'}).encode()
        require(request("/render/pdf", headers, rejected, "application/json")[0] == 503,
                "Unsafe non-embedded PDF source was not rejected.")
        pages = verify_pdf_pages(headers, pdf) if target == "linux-x64" else {
            "pdfPageInspection": "not-tested", "pdfPageExtraction": "not-tested", "pdfImport": "not-tested"}
    finally:
        if child.poll() is None:
            child.kill()
        child.wait(timeout=10)
        child.stdout.close()
    return {"format": "omi-workstation-publication-smoke/1", "sourceSha": source_sha,
            "target": target, "nodeVersion": manifest["nodeVersion"],
            "candidateManifestSha256": runtime.hash_file(directory / "publication-manifest.json", 64 * 1024)["sha256"],
            "dependencyManifestSha256": runtime.hash_file(evidence_file, 64 * 1024)["sha256"],
            "chromium": {"version": browser["version"], "playwrightVersion": browser["playwrightVersion"],
                         "executableSha256": browser_hash["sha256"], "bundled": False},
            "pdfRendering": "passed", "pdfSha256": hashlib.sha256(pdf).hexdigest(),
            "unsafePdfSource": "rejected", "jatsValidation": "passed",
            "validJatsSha256": valid_sha, "invalidJatsSha256": invalid_sha, "unsafeJatsSha256": unsafe_sha,
            **pages, "ownedProcessReaped": True, "distributionReady": False,
            "pdfxConformanceTested": False, "epubValidationTested": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["stage", "smoke"])
    parser.add_argument("target", choices=runtime.TARGETS)
    parser.add_argument("bootstrap", type=Path)
    parser.add_argument("dependencies", type=Path)
    parser.add_argument("directory", type=Path)
    parser.add_argument("source_sha")
    parser.add_argument("--browser-info", type=Path)
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--receipt", type=Path)
    args = parser.parse_args()
    if args.command == "stage":
        stage(args.bootstrap, args.dependencies, args.directory, args.target, args.source_sha)
        print("Publication candidate staged; install the same candidate lock without lifecycle scripts.")
    else:
        require(args.browser_info and args.evidence and args.receipt, "Smoke evidence arguments required.")
        require(not args.receipt.exists() and not args.receipt.is_symlink(), "Receipt already exists.")
        receipt = smoke(args.bootstrap, args.dependencies, args.directory, args.target,
                        args.source_sha, args.browser_info, args.evidence)
        write_json(args.receipt, receipt)
        print("Synthetic local publication smoke passed; distribution approval remains pending.")


if __name__ == "__main__":
    main()
