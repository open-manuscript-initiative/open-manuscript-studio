#!/usr/bin/env python3
"""Exercise the actual staged workstation with candidate npm tools and Chromium.

Only isolated, locally staged CI candidates and synthetic documents are used.
This is not a distributable installer, signature verifier or update mechanism.
"""
import argparse
import base64
from contextlib import nullcontext
import hashlib
import http.client
import importlib.util
import json
import io
import os
from pathlib import Path
import queue
import re
import shutil
import subprocess
import stat
import struct
import tempfile
import threading
import time
import zipfile

SPEC = importlib.util.spec_from_file_location(
    "runtime_candidate", Path(__file__).with_name("workstation-runtime-candidate.py"))
runtime = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runtime)

SAMPLING_SPEC = importlib.util.spec_from_file_location(
    "workstation_benchmark_sampling", Path(__file__).with_name("workstation-benchmark-sampling.py"))
sampling = importlib.util.module_from_spec(SAMPLING_SPEC)
SAMPLING_SPEC.loader.exec_module(sampling)

COMPARISON_SPEC = importlib.util.spec_from_file_location(
    "workstation_benchmark_comparison", Path(__file__).with_name("compare-workstation-benchmarks.py"))
comparison = importlib.util.module_from_spec(COMPARISON_SPEC)
COMPARISON_SPEC.loader.exec_module(comparison)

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
    # Only disclose known fixed policy codes, never arbitrary tool output.
    policy = headers.get("x-omi-workstation-status")
    detail = f", {policy}" if policy in ("low-memory", "cpu-pressure", "cleanup-unverified") else ""
    if status != 200 and not detail:
        try:
            code = json.loads(body).get("error", {}).get("code")
            if code in ("PDF_INPUT_UNSAFE", "PDF_RENDERER_UNAVAILABLE", "PDF_RENDER_FAILED",
                        "WORKSTATION_PDF_FAILED", "WORKSTATION_CLEANUP_UNVERIFIED"):
                detail = f", {code}"
        except (ValueError, AttributeError):
            pass
    require(status == 200 and headers.get("content-type", "").split(";")[0] == media,
            f"Local {media} request failed (HTTP {status}{detail}).")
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


# A fixed-size transport workload, deliberately separate from the real
# manuscript-pagination and footnote-layout acceptance fixture.
LONG_ISSUE_PAGE_COUNTS = (10, 10, 9, 9, 9, 9, 9, 9)
LONG_ISSUE_PAGES = sum(LONG_ISSUE_PAGE_COUNTS)
LONG_ISSUE_NOTE_MARKERS = 152
LONG_ISSUE_FORMAT = "omi-workstation-long-issue-performance/1"


def long_issue_fixture():
    pages = []
    ranges = []
    note_count = 0
    for article, count in enumerate(LONG_ISSUE_PAGE_COUNTS, 1):
        first = len(pages) + 1
        for offset in range(count):
            number = len(pages) + 1
            marker = f"OMIPAGE{number:03d}"
            notes = []
            for _ in range(3 if number <= 4 else 2):
                note_count += 1
                notes.append(f"<p>OMINOTE{note_count:03d} Synthetic reference note.</p>")
            heading = (f'<h2>Study {article}</h2><p><a href="https://doi.org/10.1234/omi-benchmark-{article}">'
                       f'Synthetic DOI {article}</a></p>' if offset == 0 else "")
            paragraphs = "".join(
                "<p>" + ("This synthetic editorial paragraph measures local publication processing. " * 3) + "</p>"
                for _ in range(4))
            pages.append(f'<section><h1>{marker}</h1>{heading}{paragraphs}'
                         f'<div class="notes">{"".join(notes)}</div></section>')
        ranges.append({"article": article, "firstPage": first, "lastPage": len(pages)})
    require(len(pages) == 74 and note_count == LONG_ISSUE_NOTE_MARKERS, "Invalid benchmark fixture.")
    html = ('<!doctype html><html lang="en"><head><meta charset="utf-8"><style>'
            '@page { size: A5; margin: 15mm; } body { margin: 0; font-family: serif; font-size: 10pt; }'
            'h1 { font-size: 13pt; } h2 { font-size: 12pt; } p { margin: 0 0 4pt; }'
            'section + section { break-before: page; } .notes { font-size: 8pt; }'
            '</style></head><body>' + "".join(pages) + '</body></html>')
    return html.encode("utf-8"), ranges


def verify_long_issue_pages(data, first, last):
    evidence = json.loads(data)
    require(isinstance(evidence, dict), "Invalid long issue page evidence.")
    pages = evidence.get("pages")
    require(evidence.get("pageCount") == last - first + 1 and isinstance(pages, list) and
            len(pages) == last - first + 1 and all(isinstance(page, str) for page in pages),
            "Long issue physical page count mismatch.")
    for number, page in enumerate(pages, first):
        require(re.findall(r"OMIPAGE\d{3}", page) == [f"OMIPAGE{number:03d}"],
                "Long issue physical page marker mismatch.")
        # Numbered synthetic reference markers detect loss, duplication and
        # reordering; they do not prove semantic footnote layout.
        begin = 2 * (number - 1) + min(number - 1, 4) + 1
        expected = [f"OMINOTE{i:03d}" for i in range(begin, begin + (3 if number <= 4 else 2))]
        require(re.findall(r"OMINOTE\d{3}", page) == expected,
                "Long issue reference marker mismatch.")


def benchmark_resource_snapshot(headers, *, idle_timeout=5):
    deadline = time.monotonic() + idle_timeout
    while True:
        _, body = successful(request("/resources", headers, timeout=5), "application/json")
        value = json.loads(body)
        require(isinstance(value, dict) and value.get("protocol") == "omi-workstation-resources/1" and
                type(value.get("busy")) is bool and value.get("recoveryRequired") is False,
                "Benchmark resource report unavailable or recovery required.")
        if not value["busy"]:
            break
        require(time.monotonic() < deadline, "Benchmark processor did not become idle.")
        time.sleep(0.05)
    for name in ("reserveMiB", "availableMiB", "logicalParallelism", "nodeRssMiB"):
        require(type(value.get(name)) is int and 0 <= value[name] <= 2**31,
                "Invalid benchmark resource measurement.")
    require(value["logicalParallelism"] > 0 and value.get("cpuBusyPercent") == 100 and
            128 <= value["reserveMiB"] <= 16384,
            "Unexpected benchmark resource policy.")
    return value


def parse_render_timing(headers):
    raw = headers.get("x-omi-render-timing")
    require(isinstance(raw, str) and len(raw) <= 1024, "Missing or oversized local renderer phase timing.")
    return comparison.validate_render_timing(json.loads(raw))


def benchmark_operation(headers, path, body, media, accept, *, limit=MAX_JSON, timeout=160,
                        sampler_factory=None):
    before = benchmark_resource_snapshot(headers)
    # Start observation before transmitting bytes. The sampling scans are
    # outside the timed request and the thread does not send HTTP requests.
    with sampler_factory() if sampler_factory else nullcontext() as sampler:
        started = time.perf_counter_ns()
        response_headers, result = successful(request(path, headers, body, media, limit=limit,
                                                      timeout=timeout), accept)
        elapsed = (time.perf_counter_ns() - started) // 1_000_000
        after = benchmark_resource_snapshot(headers)
    sampled = {"samples": sampler.report()} if sampler is not None else {}
    timing = {"renderTiming": parse_render_timing(response_headers)} if "x-omi-render-timing" in response_headers else {}
    attempt = after.get("lastAttempt")
    require(isinstance(attempt, dict) and attempt.get("kind") == "document",
            "Missing completed benchmark attempt.")
    for key in ("elapsedMs", "nodeCpuMs", "nodeRssMiB"):
        require(type(attempt.get(key)) is int and 0 <= attempt[key] <= 2**53-1,
                "Invalid benchmark attempt measurement.")
    # These are process snapshots, not aggregate tool-tree or peak RSS.
    return response_headers, result, {
        "elapsedMs": elapsed, "requestBodyBytes": len(body), "responseBodyBytes": len(result),
        "responseSha256": hashlib.sha256(result).hexdigest(),
        "workerElapsedMs": attempt["elapsedMs"], "workerNodeCpuMs": attempt["nodeCpuMs"],
        "workerNodeRssMiBAtEnd": attempt["nodeRssMiB"],
        "availableMiBBefore": before["availableMiB"], "availableMiBAfter": after["availableMiB"],
        **sampled, **timing,
    }


BATCH_MEDIA = "application/vnd.omi.issue-pdf-slices"


def decode_batch_fixture(payload, ranges, page_count, parent_sha256):
    header = 48 + len(ranges) * 44
    require(2 <= len(ranges) <= 8 and header <= len(payload) <= MAX_PDF + header,
            "Invalid synthetic PDF batch length.")
    require(payload[:8] == b"OMISLICE" and struct.unpack_from(">II", payload, 8) == (len(ranges), page_count)
            and payload[16:48].hex() == parent_sha256, "Synthetic batch identity mismatch.")
    offset = header
    artifacts = []
    for index, article in enumerate(ranges):
        entry = 48 + index * 44
        first, last, length = struct.unpack_from(">III", payload, entry)
        require((first, last) == (article["firstPage"], article["lastPage"])
                and 5 <= length <= len(payload) - offset, "Synthetic batch range or length mismatch.")
        pdf = payload[offset:offset+length]
        require(pdf.startswith(b"%PDF-") and hashlib.sha256(pdf).digest() == payload[entry+12:entry+44],
                "Synthetic batch PDF digest mismatch.")
        artifacts.append(pdf)
        offset += length
    require(offset == len(payload), "Unexpected synthetic batch trailing bytes.")
    return artifacts


def benchmark_long_issue(headers, runs=1, sampler_factory=None, verify_batch=False, require_timing=False):
    require(type(runs) is int and 1 <= runs <= 3, "Benchmark run count must be 1–3.")
    html, ranges = long_issue_fixture()
    job = json.dumps({"html": html.decode("utf-8")}, ensure_ascii=False).encode("utf-8")
    initial = benchmark_resource_snapshot(headers)
    measurements = []
    def measured(path, body, media, accept, **kwargs):
        return benchmark_operation(headers, path, body, media, accept,
                                   sampler_factory=sampler_factory, **kwargs)
    # The candidate smoke runs exclusively on the isolated loopback worker.
    # Do not infer the peak memory of Chromium or the whole workstation.
    for index in range(runs):
        metadata, pdf, render = measured("/render/pdf", job,
            "application/json", "application/pdf", limit=MAX_PDF)
        require(pdf.startswith(b"%PDF-") and metadata.get("x-omi-pdf-renderer") == "vivliostyle-cli" and
                metadata.get("x-omi-pdf-renderer-version") == "11.0.4", "Invalid benchmark PDF.")
        if require_timing:
            require("renderTiming" in render, "Missing long-issue renderer phase timing.")
        _, evidence, inspect = measured("/inspect/pdf-pages", pdf,
            "application/pdf", "application/json")
        verify_long_issue_pages(evidence, 1, LONG_ISSUE_PAGES)
        extracts = []
        for article in ranges:
            first, last = article["firstPage"], article["lastPage"]
            _, sliced, extract = measured(
                f"/slice/pdf?firstPage={first}&lastPage={last}", pdf,
                "application/pdf", "application/pdf", limit=MAX_PDF)
            require(sliced.startswith(b"%PDF-"), "Invalid benchmark slice.")
            _, evidence, inspect_slice = measured("/inspect/pdf-pages", sliced,
                "application/pdf", "application/json")
            verify_long_issue_pages(evidence, first, last)
            extracts.append({**article, "slice": extract, "inspect": inspect_slice})
        operations = [render, inspect] + [stage for article in extracts
                                         for stage in (article["slice"], article["inspect"])]
        row = {"run": index + 1, "render": render, "inspect": inspect,
               "articles": extracts,
               "totalRequestBodyBytes": sum(op["requestBodyBytes"] for op in operations),
               "totalResponseBodyBytes": sum(op["responseBodyBytes"] for op in operations),
               "totalOperationElapsedMs": sum(op["elapsedMs"] for op in operations)}
        if verify_batch:
            parent = hashlib.sha256(pdf).hexdigest()
            encoded = ",".join(f'{r["firstPage"]}-{r["lastPage"]}' for r in ranges)
            path = f"/slice/pdf-batch?ranges={encoded}&pageCount={LONG_ISSUE_PAGES}&sha256={parent}"
            _, payload, batch = measured(path, pdf, "application/pdf", BATCH_MEDIA,
                                          limit=MAX_PDF+48+8*44, timeout=220)
            artifacts = decode_batch_fixture(payload, ranges, LONG_ISSUE_PAGES, parent)
            checked = []
            for article, artifact in zip(ranges, artifacts):
                _, evidence, check = measured("/inspect/pdf-pages", artifact,
                                              "application/pdf", "application/json")
                verify_long_issue_pages(evidence, article["firstPage"], article["lastPage"])
                checked.append({**article, "pdfSha256": hashlib.sha256(artifact).hexdigest(),
                                "inspect": check})
            legacy_bytes = sum(item["slice"]["requestBodyBytes"] for item in extracts)
            row["batchComparison"] = {
                "extraction": batch, "articles": checked,
                "legacySliceRequestBodyBytes": legacy_bytes,
                "batchSliceRequestBodyBytes": batch["requestBodyBytes"],
                "avoidedSliceRequestBodyBytes": legacy_bytes - batch["requestBodyBytes"],
                "legacySliceElapsedMs": sum(item["slice"]["elapsedMs"] for item in extracts),
                "batchSliceElapsedMs": batch["elapsedMs"],
                "descriptiveOnly": True,
            }
        measurements.append(row)
    return {"format": LONG_ISSUE_FORMAT, "fixture": "synthetic-fixed-layout-v1",
            "htmlSha256": hashlib.sha256(html).hexdigest(), "jobSha256": hashlib.sha256(job).hexdigest(),
            "physicalPages": LONG_ISSUE_PAGES, "articleCount": len(ranges),
            "syntheticNoteMarkers": LONG_ISSUE_NOTE_MARKERS, "logicalParallelism": initial["logicalParallelism"],
            "memoryReserveMiB": initial["reserveMiB"], "cpuAdmissionDisabled": True,
            "scope": "loopback-only-client-timing-and-node-snapshots",
            "measurements": measurements, "physicalDeviceAcceptance": False,
            "serverLoadMeasured": False, "doiAnnotationsVerified": False,
            "semanticFootnoteLayoutTested": False, "peakProcessTreeMemoryTested": False,
            "sampledProcessTreeAndWorkspace": sampler_factory is not None}


EPUBCHECK_VERSION = "5.3.0"
EPUBCHECK_ARCHIVE_SHA256 = "6c07e68584b2e2ce2f89fe06e1246dfead3eb36b46b340e7d93524f29dcff6c5"
EPUBCHECK_ROOT = "epubcheck-" + EPUBCHECK_VERSION
MAX_EPUBCHECK_ARCHIVE = 128 * 1024 * 1024
MAX_EPUBCHECK_UNPACKED = 256 * 1024 * 1024
MAX_TOOL_BINARY = 256 * 1024 * 1024
PRESS_HTML = ('<!doctype html><html><head><meta charset="utf-8"><style>'
              '@page{size:210mm 297mm;bleed:3mm;marks:none;margin:20mm}'
              'body{font:12pt sans-serif}p{color:#ff0000}</style></head>'
              '<body><h1>Print specimen</h1><p>ICC and spot ink specimen.</p></body></html>')


def stage_epubcheck(archive, output):
    # Same exact upstream archive pin used by the PKP publication gate.
    require(runtime.hash_file(archive, MAX_EPUBCHECK_ARCHIVE)["sha256"] == EPUBCHECK_ARCHIVE_SHA256,
            "EPUBCheck archive SHA-256 mismatch.")
    output.mkdir(mode=0o700)
    try:
        with zipfile.ZipFile(archive) as source:
            entries = source.infolist()
            require(len(entries) <= 4096, "EPUBCheck archive entry limit exceeded.")
            seen = set()
            total = 0
            for entry in entries:
                raw = entry.filename.rstrip("/")
                parts = raw.split("/")
                require(parts[0] == EPUBCHECK_ROOT and all(
                    part and part not in (".", "..") and "\\" not in part and
                    ":" not in part and not part.endswith((".", " "))
                    for part in parts) and len(raw) <= 512,
                    "Unexpected EPUBCheck archive member path.")
                key = raw.casefold()
                require(key not in seen and not (entry.flag_bits & 1),
                        "Duplicate or encrypted EPUBCheck archive member.")
                seen.add(key)
                mode = stat.S_IFMT(entry.external_attr >> 16)
                destination = output.joinpath(*parts)
                if entry.is_dir():
                    require(mode in (0, stat.S_IFDIR), "Non-directory archive member.")
                    destination.mkdir(parents=True, exist_ok=True)
                    continue
                require(mode in (0, stat.S_IFREG) and len(parts) > 1,
                        "Linked or special EPUBCheck archive member.")
                total += entry.file_size
                require(total <= MAX_EPUBCHECK_UNPACKED and entry.file_size <= MAX_EPUBCHECK_ARCHIVE,
                        "EPUBCheck archive exceeds unpacked budget.")
                destination.parent.mkdir(parents=True, exist_ok=True)
                with source.open(entry) as stream:
                    if entry.file_size:
                        runtime.copy_member(stream, destination, entry.file_size, MAX_EPUBCHECK_ARCHIVE)
                    else:
                        with destination.open("xb"):
                            pass
        jar = output / EPUBCHECK_ROOT / "epubcheck.jar"
        jar_info = runtime.hash_file(jar, MAX_EPUBCHECK_ARCHIVE)
        write_json(output / "epubcheck-stage.json", {
            "version": EPUBCHECK_VERSION, "archiveSha256": EPUBCHECK_ARCHIVE_SHA256,
            "jar": jar_info, "approval": "pending", "distributionReady": False})
    except BaseException:
        shutil.rmtree(output)
        raise


def java21_version(output):
    """Use JVM properties instead of vendor-dependent human-readable banners."""
    keys = {"java.specification.version", "java.version", "java.runtime.version"}
    properties = {}
    for line in output.splitlines():
        key, separator, value = line.strip().partition("=")
        key = key.strip()
        if separator and key in keys:
            require(key not in properties, "Duplicate Java version property.")
            properties[key] = value.strip()
    require(properties.get("java.specification.version") == "21",
            "Expected the Java 21 runner runtime.")
    # The runtime property includes the actual build number (for example
    # 21.0.13+2-LTS). java.version alone can omit that information.
    version_pattern = r"21(?:\.[0-9]+){0,3}(?:[-+][A-Za-z0-9.+-]+)?"
    require(re.fullmatch(version_pattern, properties.get("java.version", "")) and
            re.fullmatch(version_pattern, properties.get("java.runtime.version", "")),
            "Invalid Java 21 version properties.")
    return properties["java.runtime.version"]


def epub_configuration(home):
    home = home.resolve(strict=True)
    jar = home / EPUBCHECK_ROOT / "epubcheck.jar"
    metadata = home / "epubcheck-stage.json"
    runtime.regular_size(metadata, 16 * 1024)
    require(json.loads(metadata.read_text(encoding="utf-8")) == {
        "version": EPUBCHECK_VERSION, "archiveSha256": EPUBCHECK_ARCHIVE_SHA256,
        "jar": runtime.hash_file(jar, MAX_EPUBCHECK_ARCHIVE),
        "approval": "pending", "distributionReady": False},
        "EPUBCheck staged identity mismatch.")
    # setup-java's selected JDK is authoritative for this CI drill.
    # Do not accidentally probe a different system Java on PATH.
    java_home = os.environ.get("JAVA_HOME")
    executable = (Path(java_home) / "bin" / ("java.exe" if os.name == "nt" else "java")
                  if java_home else shutil.which("java"))
    require(executable, "Runner Java is missing.")
    java = Path(executable).resolve(strict=True)
    result = subprocess.run([str(java), "-XshowSettings:properties", "-version"],
                            env=runtime.local_environment(),
                            capture_output=True, timeout=15, check=True)
    java_version = java21_version((result.stdout + b"\n" + result.stderr).decode("utf-8", errors="replace"))
    return {"EPUBCHECK_JAR": str(jar), "EPUBCHECK_JAVA_BIN": str(java)}, {
        "version": EPUBCHECK_VERSION, "archiveSha256": EPUBCHECK_ARCHIVE_SHA256,
        "jarSha256": runtime.hash_file(jar, MAX_EPUBCHECK_ARCHIVE)["sha256"],
        "javaVersion": java_version, "javaExecutableSha256": runtime.hash_file(java, MAX_TOOL_BINARY)["sha256"],
        "bundled": False}


def epub_specimen(valid=True):
    # Small, deterministic, synthetic EPUB 3.0. No manuscript input or network.
    container = ('<?xml version="1.0" encoding="UTF-8"?>'
                 '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                 '<rootfiles><rootfile full-path="EPUB/package.opf" '
                 'media-type="application/oebps-package+xml"/></rootfiles></container>')
    opf = ('<?xml version="1.0" encoding="UTF-8"?>'
           '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="en">'
           '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
           '<dc:identifier id="pub-id">urn:uuid:0c56c640-1a9c-4c78-a0f8-0e0504c5c6e8</dc:identifier>'
           '<dc:title>Local EPUB specimen</dc:title><dc:language>en</dc:language>'
           '<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata>'
           '<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
           '<item id="text" href="text.xhtml" media-type="application/xhtml+xml"/></manifest>'
           '<spine><itemref idref="text"/></spine></package>')
    nav = ('<?xml version="1.0" encoding="UTF-8"?>'
           '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">'
           '<head><title>Contents</title></head><body><nav epub:type="toc" id="toc">'
           '<h1>Contents</h1><ol><li><a href="text.xhtml">Local chapter</a></li></ol></nav></body></html>')
    chapter = ('<?xml version="1.0" encoding="UTF-8"?>'
               '<html xmlns="http://www.w3.org/1999/xhtml" lang="en" xml:lang="en">'
               '<head><title>Local chapter</title></head><body><h1>Local chapter</h1>'
               '<p>Synthetic publication validation only.</p></body></html>')
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        def add(name, value, compression=zipfile.ZIP_DEFLATED):
            entry = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            archive.writestr(entry, value, compress_type=compression)
        add("mimetype", "application/epub+zip" if valid else "zpplication/epub+zip", zipfile.ZIP_STORED)
        add("META-INF/container.xml", container)
        add("EPUB/package.opf", opf)
        add("EPUB/nav.xhtml", nav)
        add("EPUB/text.xhtml", chapter)
    return stream.getvalue()


def validate_epub(headers, data, valid):
    _, response = successful(request("/validate/epub", headers, data, "application/epub+zip",
                                     timeout=110), "application/json")
    result = json.loads(response)
    digest = hashlib.sha256(data).hexdigest()
    require(result.get("protocol") == "omi-epubcheck/1" and result.get("version") == EPUBCHECK_VERSION and
            result.get("sha256") == digest and result.get("valid") is valid and
            isinstance(result.get("codes"), list) and (valid or bool(result["codes"])),
            "Local EPUBCheck receipt does not match the specimen.")
    return digest


def press_configuration(icc_path, preflight_python):
    # Only the CI-owned optional Linux press drill uses these explicit tools.
    icc = icc_path.resolve(strict=True)
    icc_info = runtime.hash_file(icc, 8 * 1024 * 1024)
    gs_path = shutil.which("gs")
    require(gs_path, "Ghostscript missing.")
    gs = Path(gs_path).resolve(strict=True)
    python = Path("/usr/bin/python3").resolve(strict=True)
    env = runtime.local_environment()
    gs_version = subprocess.run([str(gs), "--version"], env=env, capture_output=True,
                                timeout=15, check=True).stdout.decode("ascii").strip()
    require(re.fullmatch(r"10\.(?:0[5-9]|[1-9]\d)\.\d+", gs_version),
            "Ghostscript 10.05+ required for press candidate.")
    versions = subprocess.run([str(python), "-I", "-c",
        "import sys,json,pypdf; print(json.dumps([sys.version.split()[0],pypdf.__version__]))"],
        env=env, capture_output=True, timeout=15, check=True)
    py_version, pypdf = json.loads(versions.stdout)
    # The independent preflight uses the same pinned wheels as the existing
    # press-production gate, not Debian's older pikepdf 9.5 API.
    # Preserve the venv executable path (resolving it would escape the venv).
    preflight_python = preflight_python.absolute()
    independent = subprocess.run([str(preflight_python), "-I", "-c",
        "import sys,json,pikepdf; from PIL import Image; assert sys.version_info[:2]==(3,12); assert hasattr(pikepdf.Pdf,'check_pdf_syntax'); print(json.dumps([sys.version.split()[0],pikepdf.__version__,Image.__version__]))"],
        env=env, capture_output=True, timeout=15, check=True)
    independent_version, pikepdf, pillow = json.loads(independent.stdout)
    require(pikepdf == "10.18.3" and pillow == "12.3.0", "Independent preflight must use the reviewed wheel lock.")
    return {"PRINT_GHOSTSCRIPT_BIN": str(gs), "PRINT_PYTHON_BIN": str(python),
            "PRINT_ICC_PRINTER_CMYK": str(icc), "PRINT_ICC_PRINTER_CMYK_SHA256": icc_info["sha256"],
            "PRINT_PDFX_VALIDATION_POLICY": "optional"}, {
                "ghostscriptVersion": gs_version, "ghostscriptExecutableSha256": runtime.hash_file(gs, MAX_TOOL_BINARY)["sha256"],
                "pythonVersion": py_version, "pythonExecutableSha256": runtime.hash_file(python, MAX_TOOL_BINARY)["sha256"],
                "pypdfVersion": pypdf, "preflightPythonVersion": independent_version,
                "pikepdfVersion": pikepdf, "pillowVersion": pillow,
                "iccSha256": icc_info["sha256"], "bundled": False}


def verify_press(headers, tool_info, standard, preflight_python):
    settings = {"version": 1, "standard": standard, "condition": "printer-cmyk", "intent": "relative",
                "blackPointCompensation": True, "preserveBlack": True, "overprint": "preserve",
                "bleedMm": 3, "cropMarks": True, "maxInkPercent": 300,
                "inks": [{"name": "OMI Red", "kind": "spot", "sourceRgb": "#ff0000",
                          "cmyk": [0, 100, 100, 0], "overprint": True}]}
    job = json.dumps({"html": PRESS_HTML, "settings": settings}).encode("utf-8")
    _, payload = successful(request("/render/press", headers, job, "application/json",
                                    limit=16 * 1024 * 1024, timeout=580), "application/json")
    artifact = json.loads(payload)
    pdf = base64.b64decode(artifact["pdf"], validate=True)
    report = artifact["report"]
    digest = hashlib.sha256(pdf).hexdigest()
    require(5 <= len(pdf) <= MAX_PDF and pdf.startswith(b"%PDF-") and
            report["protocol"] == "omi-press-pdf/1" and report["standard"] == standard and
            report["pdfSha256"] == digest and report["iccSha256"] == tool_info["iccSha256"] and
            report["engine"] == {"name": "ghostscript", "version": tool_info["ghostscriptVersion"]} and
            report["structuralChecks"] == "passed" and report["pageCount"] == 1 and
            report["embeddedFontCount"] >= 1 and report["spotPlates"] == ["OMI Red"] and
            report["independentPdfXValidation"] == "not-run" and
            report["independentPdfXValidationRequired"] is False,
            "Press artifact identity or structural receipt mismatch.")
    page = report["pages"][0]
    require(abs(page["trimMm"][0] - 210) < .1 and abs(page["trimMm"][1] - 297) < .1 and
            abs(page["bleedMm"] - 3) < .1, "Unexpected press trim/bleed geometry.")
    # Use the existing independent partial preflight on exactly the returned
    # bytes, not a separately rendered sample. Never label this full ISO validation.
    with tempfile.TemporaryDirectory(prefix="omi-local-press-review-") as directory:
        path = Path(directory) / "specimen.pdf"
        path.write_bytes(pdf)
        output = Path(directory) / "partial.json"
        result = subprocess.run([str(preflight_python.absolute()), str(Path(__file__).with_name("partial-pdfx-preflight.py").resolve()),
                                 standard, str(path), str(output)], env=runtime.local_environment(),
                                timeout=60, check=False)
        runtime.regular_size(output, MAX_JSON)
        partial = json.loads(output.read_text(encoding="utf-8"))
        # Bounded status-only diagnostics for these synthetic CI specimens.
        # Never print PDF bytes, subprocess logs or arbitrary report content.
        checks = partial.get("checks", {})
        allowed_checks = ("syntax", "encryption", "identification", "output-intent",
                          "page-boxes", "font-programs", "attachments", "icc-transform",
                          "color-spaces", "transparency")
        if result.returncode:
            statuses = {key: checks.get(key) if checks.get(key) in
                        ("passed", "failed", "error", "not-run") else "invalid"
                        for key in allowed_checks}
            raise ValueError(f"Independent partial preflight exited {result.returncode}: {statuses}")
        require(partial["protocol"] == "omi-partial-preflight/1" and partial["scope"] == "partial" and
                partial["standard"] == standard and partial["sha256"] == digest and
                partial["status"] == "passed" and partial["version"] == tool_info["pikepdfVersion"],
                "Independent partial preflight did not verify the returned bytes.")
        require(runtime.hash_file(path, MAX_PDF)["sha256"] == digest,
                "Independent check changed the PDF.")
    return {"standard": standard, "pdfSha256": digest, "structuralChecks": "passed",
            "partialPreflight": partial, "fullIsoValidation": "not-run"}


def smoke(bootstrap, dependencies, directory, target, source_sha, browser_info, evidence,
          epub_home=None, press_icc=None, preflight_python=None, long_issue_runs=0):
    require(type(long_issue_runs) is int and 0 <= long_issue_runs <= 3 and
            (not long_issue_runs or target == "linux-x64"), "Long issue benchmark requires Linux PDF tools.")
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
                "VIVLIOSTYLE_TIMEOUT_SECONDS": "120",
                # Functional artifact smoke must not depend on unrelated
                # hosted runner CPU contention. Separate deterministic
                # workstation tests exercise CPU admission and recovery.
                "OMI_WORKSTATION_CPU_BUSY_PERCENT": "100"})
    epub_tools = None
    press_tools = None
    if epub_home is not None:
        epub_env, epub_tools = epub_configuration(epub_home)
        env.update(epub_env)
    if press_icc is not None:
        require(target == "linux-x64", "Press drill currently requires the Linux test toolchain.")
        require(preflight_python is not None, "Independent pinned preflight Python is required.")
        press_env, press_tools = press_configuration(press_icc, preflight_python)
        env.update(press_env)
    # A private, harness-owned temporary parent makes workspace sampling
    # independent of other users' temporary files. Never recursively sweep
    # it after a failed or uncertain run: the worker may have left children.
    benchmark_temp = None
    if long_issue_runs:
        # Nested Chromium profile/socket paths must stay short on Linux.
        # Preserve private mkdtemp ownership; no fixed shared directory.
        benchmark_temp = Path(tempfile.mkdtemp(prefix="omi-b-"))
        for key in list(env):
            if key.upper() in ("TMP", "TEMP", "TMPDIR"):
                del env[key]
        env.update({key: str(benchmark_temp) for key in ("TMP", "TEMP", "TMPDIR")})
    try:
        child = subprocess.Popen(
            [str(node.resolve()), str((directory / "workstation.mjs").resolve()), runtime.ORIGIN],
            cwd=directory, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
    except BaseException:
        if benchmark_temp is not None:
            benchmark_temp.rmdir()
        raise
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
        initial_render_timing = parse_render_timing(metadata)
        # An active/remote resource must be rejected before rendering.
        rejected = json.dumps({"html": '<img src="https://invalid.example.test/private.png">'}).encode()
        rejection = request("/render/pdf", headers, rejected, "application/json")
        require(rejection[0] == 503 and
                rejection[1].get("x-omi-workstation-status") not in ("low-memory", "cpu-pressure", "cleanup-unverified") and
                json.loads(rejection[2]).get("error", {}).get("code") == "PDF_INPUT_UNSAFE",
                "Unsafe non-embedded PDF source was not rejected by source validation.")
        pages = verify_pdf_pages(headers, pdf) if target == "linux-x64" else {
            "pdfPageInspection": "not-tested", "pdfPageExtraction": "not-tested", "pdfImport": "not-tested"}
        epub_receipt = {"epubValidationTested": False}
        if epub_tools is not None:
            epub_receipt = {"epubValidationTested": True, "epubcheck": epub_tools,
                            "validEpubSha256": validate_epub(headers, epub_specimen(True), True),
                            "invalidEpubSha256": validate_epub(headers, epub_specimen(False), False)}
        long_issue_receipt = {}
        if long_issue_runs:
            long_issue_receipt["longIssueBenchmark"] = benchmark_long_issue(
                headers, long_issue_runs,
                sampler_factory=lambda: sampling.LinuxWorkstationSampler(child.pid, benchmark_temp),
                verify_batch=True, require_timing=True)
        press_receipt = {"pressProductionTested": False, "pdfxConformanceTested": False,
                         "pressProofTested": False}
        if press_tools is not None:
            press_receipt.update({"pressProductionTested": True, "pressTools": press_tools,
                "pressArtifacts": [verify_press(headers, press_tools, standard, preflight_python)
                                   for standard in ("pdfx-4", "pdfx-1a")]})
    finally:
        if child.poll() is None:
            child.kill()
        child.wait(timeout=10)
        child.stdout.close()
        if benchmark_temp is not None:
            # Only remove the empty directory. Unverified contents are left
            # on the isolated runner for operator review, never uploaded.
            try:
                benchmark_temp.rmdir()
                benchmark_parent_empty = True
            except OSError:
                benchmark_parent_empty = False
    if long_issue_runs:
        long_issue_receipt["longIssueBenchmark"]["benchmarkTempParentRemoved"] = benchmark_parent_empty
    return {"format": "omi-workstation-publication-smoke/1", "sourceSha": source_sha,
            "target": target, "nodeVersion": manifest["nodeVersion"],
            "candidateManifestSha256": runtime.hash_file(directory / "publication-manifest.json", 64 * 1024)["sha256"],
            "dependencyManifestSha256": runtime.hash_file(evidence_file, 64 * 1024)["sha256"],
            "chromium": {"version": browser["version"], "playwrightVersion": browser["playwrightVersion"],
                         "executableSha256": browser_hash["sha256"], "bundled": False},
            "pdfRendering": "passed", "pdfSha256": hashlib.sha256(pdf).hexdigest(),
            "initialRenderTiming": initial_render_timing,
            "unsafePdfSource": "rejected", "jatsValidation": "passed",
            "validJatsSha256": valid_sha, "invalidJatsSha256": invalid_sha, "unsafeJatsSha256": unsafe_sha,
            **pages, **epub_receipt, **press_receipt, **long_issue_receipt,
            "ownedProcessReaped": True, "distributionReady": False}


def main():
    # Separate explicit archive staging command, no implicit downloads.
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == "stage-epubcheck":
        parser = argparse.ArgumentParser(description="Stage exact pinned EPUBCheck archive.")
        parser.add_argument("archive", type=Path)
        parser.add_argument("output", type=Path)
        args = parser.parse_args(sys.argv[2:])
        stage_epubcheck(args.archive, args.output)
        print("Pinned EPUBCheck review candidate staged.")
        return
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
    parser.add_argument("--epub-home", type=Path)
    parser.add_argument("--press-icc", type=Path)
    parser.add_argument("--preflight-python", type=Path)
    parser.add_argument("--long-issue-runs", type=int, choices=range(1, 4), default=0,
                        help="Measure the synthetic 74-page issue on a staged Linux workstation.")
    args = parser.parse_args()
    if args.command == "stage":
        stage(args.bootstrap, args.dependencies, args.directory, args.target, args.source_sha)
        print("Publication candidate staged; install the same candidate lock without lifecycle scripts.")
    else:
        require(args.browser_info and args.evidence and args.receipt, "Smoke evidence arguments required.")
        require(not args.receipt.exists() and not args.receipt.is_symlink(), "Receipt already exists.")
        receipt = smoke(args.bootstrap, args.dependencies, args.directory, args.target,
                        args.source_sha, args.browser_info, args.evidence,
                        args.epub_home, args.press_icc, args.preflight_python, args.long_issue_runs)
        write_json(args.receipt, receipt)
        print("Synthetic local publication smoke passed; distribution approval remains pending.")


if __name__ == "__main__":
    main()
