import hashlib
import importlib.util
import io
import json
import os
import re
from pathlib import Path
import tarfile
import tempfile
import sys
import time
import subprocess
import unittest
import zipfile
from unittest.mock import patch

MODULE = Path(__file__).resolve().parents[1] / "scripts" / "workstation-publication-candidate.py"
spec = importlib.util.spec_from_file_location("publication_candidate", MODULE)
publication = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publication)
runtime = publication.runtime
COMPARE_SPEC = importlib.util.spec_from_file_location(
    "benchmark_comparison", MODULE.with_name("compare-workstation-benchmarks.py"))
comparison = importlib.util.module_from_spec(COMPARE_SPEC)
COMPARE_SPEC.loader.exec_module(comparison)
SHA = "a" * 40


class PublicationCandidateTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        module = self.root / "workstation.mjs"
        module.write_bytes(b"// synthetic worker")
        version, base, name, _ = runtime.load_pin("linux-x64")
        archive = self.root / name
        with tarfile.open(archive, "w:xz") as source:
            for path, data in [(base + "/bin/node", b"synthetic node"),
                               (base + "/LICENSE", b"synthetic notice")]:
                info = tarfile.TarInfo(path)
                info.size = len(data)
                source.addfile(info, io.BytesIO(data))
        self.pin = (version, base, name, hashlib.sha256(archive.read_bytes()).hexdigest())
        self.bootstrap = self.root / "bootstrap"
        with patch.object(runtime, "load_pin", return_value=self.pin):
            runtime.stage("linux-x64", module, self.bootstrap, SHA, archive)
        self.dependencies = self.root / "dependencies"
        self.dependencies.mkdir()
        (self.dependencies / "package.json").write_text("{}", encoding="utf-8")
        (self.dependencies / "package-lock.json").write_text("{}", encoding="utf-8")
        self.output = self.root / "publication"

    def stage(self):
        return publication.stage(self.bootstrap, self.dependencies, self.output, "linux-x64", SHA)

    def verify(self):
        return publication.verify_candidate(
            self.bootstrap, self.dependencies, self.output, "linux-x64", SHA)

    def test_exact_bootstrap_and_lock_bound_after_install(self):
        with patch.object(runtime, "load_pin", return_value=self.pin):
            manifest = self.stage()
            self.assertEqual(manifest["approval"], "pending")
            self.assertFalse(manifest["distributionReady"])
            self.assertFalse(manifest["chromiumBundled"])
            (self.output / "node_modules").mkdir()
            (self.output / "sbom.cdx.json").write_text("{}", encoding="utf-8")
            self.assertEqual(self.verify()[0], manifest)
            with self.assertRaises(FileExistsError):
                self.stage()
            (self.output / "package-lock.json").write_text('{"tampered":true}', encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "changed"):
                self.verify()

    def test_missing_or_unexpected_candidate_files_fail_closed(self):
        with patch.object(runtime, "load_pin", return_value=self.pin):
            self.stage()
            with self.assertRaisesRegex(ValueError, "file set"):
                self.verify()
            (self.output / "node_modules").mkdir()
            (self.output / "sbom.cdx.json").write_text("{}", encoding="utf-8")
            (self.output / "unknown.exe").write_bytes(b"unknown")
            with self.assertRaisesRegex(ValueError, "file set"):
                self.verify()

    def test_jats_receipt_must_bind_exact_input_and_version(self):
        result = {"version": "1.4", "tagSet": "articleauthoring", "schemaVariant": "MathML3",
                  "schemaPackage": "@jats4r/dtds@0.0.10", "engine": "libxml2-wasm@0.7.2",
                  "valid": True, "diagnostics": [],
                  "xmlSha256": hashlib.sha256(publication.JATS).hexdigest()}
        def response():
            return (200, {"content-type": "application/json"}, json.dumps(result).encode())
        with patch.object(publication, "request", side_effect=lambda *args: response()):
            self.assertEqual(publication.validate_jats({}, publication.JATS, True), result["xmlSha256"])
            result["xmlSha256"] = "b" * 64
            with self.assertRaisesRegex(ValueError, "receipt"):
                publication.validate_jats({}, publication.JATS, True)
            result["xmlSha256"] = hashlib.sha256(publication.JATS).hexdigest()
            result["engine"] = "libxml2-wasm@0.0.0"
            with self.assertRaisesRegex(ValueError, "receipt"):
                publication.validate_jats({}, publication.JATS, True)


    def test_java_version_uses_properties_not_vendor_banner(self):
        for newline in ("\n", "\r\n"):
            for banner in ('openjdk version "21.0.13" 2026-10-20 LTS',
                           "openjdk 21.0.13 2026-10-20 LTS",
                           "Temurin runtime"):
                output = newline.join([
                    "Property settings:",
                    "    java.specification.version = 21",
                    "    java.version = 21.0.13",
                    "    java.runtime.version = 21.0.13+2-LTS",
                    banner,
                ])
                self.assertEqual(publication.java21_version(output), "21.0.13+2-LTS")
        with self.assertRaisesRegex(ValueError, "Java 21"):
            publication.java21_version("java.specification.version = 25\n"
                                       "java.version = 25.0.1\njava.runtime.version = 25.0.1+2")
        with self.assertRaisesRegex(ValueError, "version properties"):
            publication.java21_version("java.specification.version = 21\n"
                                       "java.version = 21.0.13\njava.runtime.version = 25.0.1+2")
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            publication.java21_version("java.specification.version = 21\n"
                                       "java.specification.version = 25")
        with self.assertRaisesRegex(ValueError, "Java 21"):
            publication.java21_version('openjdk version "21.0.13"')

    def test_epub_fixture_and_exact_receipt(self):
        valid = publication.epub_specimen()
        invalid = publication.epub_specimen(False)
        self.assertNotEqual(valid, invalid)
        self.assertEqual(valid, publication.epub_specimen())
        with zipfile.ZipFile(io.BytesIO(valid)) as archive:
            self.assertEqual(archive.infolist()[0].filename, "mimetype")
            self.assertEqual(archive.infolist()[0].compress_type, zipfile.ZIP_STORED)
            self.assertEqual(archive.read("mimetype"), b"application/epub+zip")
        response = {"protocol": "omi-epubcheck/1", "version": "5.3.0",
                    "sha256": hashlib.sha256(valid).hexdigest(), "valid": True, "codes": []}
        with patch.object(publication, "request",
                          side_effect=lambda *args, **kwargs: (
                              200, {"content-type": "application/json"}, json.dumps(response).encode())):
            self.assertEqual(publication.validate_epub({}, valid, True), response["sha256"])
            response["sha256"] = "b" * 64
            with self.assertRaisesRegex(ValueError, "receipt"):
                publication.validate_epub({}, valid, True)
            response["sha256"] = hashlib.sha256(invalid).hexdigest()
            response["valid"] = False
            with self.assertRaisesRegex(ValueError, "receipt"):
                publication.validate_epub({}, invalid, False)
            response["codes"] = ["PKG-007"]
            self.assertEqual(publication.validate_epub({}, invalid, False), response["sha256"])

    def test_epubcheck_archive_pin_and_path_rejection(self):
        archive = self.root / "epubcheck.zip"
        output = self.root / "epubcheck"
        with zipfile.ZipFile(archive, "w") as source:
            source.writestr(publication.EPUBCHECK_ROOT + "/epubcheck.jar", b"fixture")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            publication.stage_epubcheck(archive, output)
        self.assertFalse(output.exists())
        with patch.object(publication, "EPUBCHECK_ARCHIVE_SHA256",
                          hashlib.sha256(archive.read_bytes()).hexdigest()):
            publication.stage_epubcheck(archive, output)
        self.assertEqual((output / publication.EPUBCHECK_ROOT / "epubcheck.jar").read_bytes(), b"fixture")
        bad = self.root / "unsafe.zip"
        with zipfile.ZipFile(bad, "w") as source:
            source.writestr(publication.EPUBCHECK_ROOT + "/../escape", b"not allowed")
        with patch.object(publication, "EPUBCHECK_ARCHIVE_SHA256",
                          hashlib.sha256(bad.read_bytes()).hexdigest()):
            with self.assertRaisesRegex(ValueError, "path"):
                publication.stage_epubcheck(bad, self.root / "unsafe")
        self.assertFalse((self.root / "unsafe").exists())


    @staticmethod
    def long_page_evidence(first, last):
        pages = []
        for number in range(first, last + 1):
            begin = 2 * (number - 1) + min(number - 1, 4) + 1
            count = 3 if number <= 4 else 2
            pages.append(f"OMIPAGE{number:03d} " +
                         " ".join(f"OMINOTE{i:03d}" for i in range(begin, begin + count)))
        return json.dumps({"pageCount": len(pages), "pages": pages}).encode()

    def test_long_issue_fixture_is_deterministic_and_has_exact_ranges(self):
        html, ranges = publication.long_issue_fixture()
        self.assertEqual(publication.long_issue_fixture(), (html, ranges))
        self.assertEqual(re.findall(rb"OMIPAGE\d{3}", html),
                         [f"OMIPAGE{i:03d}".encode() for i in range(1, 75)])
        self.assertEqual(re.findall(rb"OMINOTE\d{3}", html),
                         [f"OMINOTE{i:03d}".encode() for i in range(1, 153)])
        self.assertEqual(html.count(b"https://doi.org/"), 8)
        self.assertEqual([(r["firstPage"], r["lastPage"]) for r in ranges],
                         [(1, 10), (11, 20), (21, 29), (30, 38), (39, 47),
                          (48, 56), (57, 65), (66, 74)])
        self.assertLess(len(html), 1024 * 1024)

    def test_long_issue_page_evidence_rejects_missing_reordered_or_duplicate_markers(self):
        source = self.long_page_evidence(1, 74)
        publication.verify_long_issue_pages(source, 1, 74)
        publication.verify_long_issue_pages(self.long_page_evidence(66, 74), 66, 74)
        for replacement in [
            source.replace(b"OMIPAGE001", b"OMIPAGE002"),
            source.replace(b"OMINOTE152", b"OMINOTE151"),
            source.replace(b"OMINOTE003", b""),
        ]:
            with self.assertRaisesRegex(ValueError, "marker mismatch"):
                publication.verify_long_issue_pages(replacement, 1, 74)
        with self.assertRaisesRegex(ValueError, "page count mismatch"):
            publication.verify_long_issue_pages(self.long_page_evidence(1, 73), 1, 74)

    @staticmethod
    def benchmark_resources(**overrides):
        return {"protocol": "omi-workstation-resources/1", "busy": False,
                "recoveryRequired": False, "reserveMiB": 256, "availableMiB": 4096,
                "logicalParallelism": 4, "nodeRssMiB": 200, "cpuBusyPercent": 100,
                "lastAttempt": {"kind": "document", "elapsedMs": 12,
                                "nodeCpuMs": 5, "nodeRssMiB": 200}, **overrides}

    def test_benchmark_resource_policy_and_attempt_validation(self):
        def response(value):
            return 200, {"content-type": "application/json"}, json.dumps(value).encode()
        with patch.object(publication, "request", return_value=response(self.benchmark_resources())):
            self.assertEqual(publication.benchmark_resource_snapshot({})["availableMiB"], 4096)
        for changes in ({"recoveryRequired": True}, {"cpuBusyPercent": 90},
                        {"availableMiB": -1}, {"nodeRssMiB": True}):
            with patch.object(publication, "request",
                              return_value=response(self.benchmark_resources(**changes))):
                with self.assertRaises(ValueError):
                    publication.benchmark_resource_snapshot({})
        with patch.object(publication, "request", return_value=response(self.benchmark_resources(busy=True))):
            with self.assertRaisesRegex(ValueError, "did not become idle"):
                publication.benchmark_resource_snapshot({}, idle_timeout=0)
        pdf = b"%PDF-1.7 synthetic"
        with patch.object(publication, "benchmark_resource_snapshot",
                          side_effect=[self.benchmark_resources(), self.benchmark_resources(lastAttempt=None)]):
            with patch.object(publication, "request", return_value=(200, {"content-type": "application/pdf"}, pdf)):
                with self.assertRaisesRegex(ValueError, "Missing completed"):
                    publication.benchmark_operation({}, "/render/pdf", b"{}", "application/json", "application/pdf")

    def test_benchmark_measures_full_issue_and_every_slice_without_retry(self):
        operations = []
        def request(path, headers, body=None, media=None, **kwargs):
            if path == "/resources":
                return 200, {"content-type": "application/json"}, json.dumps(self.benchmark_resources()).encode()
            operations.append(path)
            if path == "/render/pdf":
                return 200, {"content-type": "application/pdf", "x-omi-pdf-renderer": "vivliostyle-cli",
                             "x-omi-pdf-renderer-version": "11.0.4"}, b"%PDF-1.7 1-74"
            if path.startswith("/slice/pdf?"):
                match = re.fullmatch(r"/slice/pdf\?firstPage=(\d+)&lastPage=(\d+)", path)
                self.assertIsNotNone(match)
                self.assertEqual(body, b"%PDF-1.7 1-74")
                return 200, {"content-type": "application/pdf"}, b"%PDF-1.7 " + "-".join(match.groups()).encode()
            if path == "/inspect/pdf-pages":
                first, last = map(int, body.split()[-1].split(b"-"))
                return 200, {"content-type": "application/json"}, self.long_page_evidence(first, last)
            self.fail("Unexpected benchmark request")
        with patch.object(publication, "request", side_effect=request):
            receipt = publication.benchmark_long_issue({}, runs=2)
        self.assertEqual(receipt["physicalPages"], 74)
        self.assertEqual(receipt["articleCount"], 8)
        self.assertEqual(receipt["syntheticNoteMarkers"], 152)
        self.assertFalse(receipt["semanticFootnoteLayoutTested"])
        self.assertFalse(receipt["peakProcessTreeMemoryTested"])
        self.assertEqual(len(receipt["measurements"]), 2)
        self.assertEqual(len(operations), 36)
        for run in receipt["measurements"]:
            self.assertEqual(len(run["articles"]), 8)
            self.assertGreater(run["totalRequestBodyBytes"], run["render"]["requestBodyBytes"])
            self.assertEqual(run["render"]["workerNodeCpuMs"], 5)
            self.assertEqual(run["render"]["responseSha256"], hashlib.sha256(b"%PDF-1.7 1-74").hexdigest())
        with self.assertRaisesRegex(ValueError, "run count"):
            publication.benchmark_long_issue({}, runs=4)
        with patch.object(publication, "benchmark_resource_snapshot", return_value=self.benchmark_resources()):
            with patch.object(publication, "request", return_value=(503, {"x-omi-workstation-status": "low-memory"}, b"")) as failed:
                with self.assertRaisesRegex(ValueError, "low-memory"):
                    publication.benchmark_long_issue({})
                self.assertEqual(failed.call_count, 1)


    def test_linux_process_sampling_tracks_identity_and_reparented_descendants(self):
        sampler = publication.sampling.ProcessSamples(10, 100, 4096, 100)
        sampler.add({10: (10, 1, 100, 20, 10), 11: (11, 10, 101, 3, 5),
                     12: (12, 11, 102, 2, 4), 20: (20, 1, 90, 800, 900)}, True)
        sampler.add({10: (10, 1, 100, 25, 12), 11: (11, 1, 101, 8, 6),
                     12: (12, 20, 999, 1000, 1000), 13: (13, 11, 103, 7, 8)}, True)
        sampler.add({10: (10, 1, 100, 30, 11), 13: (13, 1, 103, 9, 7)}, False)
        result = sampler.report()
        self.assertEqual(result["observedProcessIdentities"], 4)
        self.assertEqual(result["sampledPeakSummedRssBytes"], 26 * 4096)
        self.assertEqual(result["sampledPeakObservedProcesses"], 3)
        self.assertEqual(result["observedCpuDeltaMsLowerBound"], 170)
        self.assertEqual(result["partialOrUnavailableProcessScans"], 1)
        sampler.add({10: (10, 1, 999, 2000, 1000)}, True)
        self.assertEqual(sampler.report()["partialOrUnavailableProcessScans"], 2)

    def test_proc_stat_parser_handles_parentheses_and_rejects_short_records(self):
        fields = ["S", "1", "10", "10", "0", "0", "0", "0", "0", "0", "0",
                  "7", "3", "0", "0", "0", "0", "1", "0", "99", "4096", "5"]
        row = publication.sampling.parse_proc_stat(
            ("10 (name with ) spaces) " + " ".join(fields)).encode())
        self.assertEqual(row, (10, 1, 99, 10, 5))
        with self.assertRaises(ValueError):
            publication.sampling.parse_proc_stat(b"10 (short) S")

    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux procfs and directory FDs")
    def test_workspace_sampling_counts_only_owned_regular_files_once(self):
        root = self.root / "sample"
        root.mkdir()
        (root / "nested").mkdir()
        file = root / "nested" / "data"
        file.write_bytes(b"x" * 8192)
        os.link(file, root / "hardlink")
        outside = self.root / "outside"
        outside.write_bytes(b"x" * 50000)
        (root / "link").symlink_to(outside)
        (root / "dirlink").symlink_to(self.root, target_is_directory=True)
        apparent, allocated, complete = publication.sampling.workspace_bytes(root)
        self.assertTrue(complete)
        self.assertEqual(apparent, 8192)
        self.assertEqual(allocated, file.stat().st_blocks * 512)
        with patch.object(publication.sampling, "MAX_DISK_ENTRIES", 1):
            self.assertFalse(publication.sampling.workspace_bytes(root)[2])

    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux procfs")
    def test_real_child_and_workspace_are_sampled(self):
        workspace = self.root / "sample"
        workspace.mkdir()
        script = ("import pathlib,sys,time; "
                  "pathlib.Path(sys.argv[1]).write_bytes(b'x'*16384); "
                  "time.sleep(10)")
        child = subprocess.Popen([sys.executable, "-c", script, str(workspace / "data")])
        try:
            with publication.sampling.LinuxWorkstationSampler(os.getpid(), workspace) as sampler:
                deadline = time.monotonic() + 3
                while not (workspace / "data").exists() and time.monotonic() < deadline:
                    time.sleep(0.02)
                self.assertTrue((workspace / "data").exists())
            result = sampler.report()
            self.assertGreaterEqual(result["processSamples"], 2)
            self.assertGreaterEqual(result["sampledPeakObservedProcesses"], 2)
            self.assertGreaterEqual(result["sampledPeakWorkspaceApparentBytes"], 16384)
        finally:
            child.terminate()
            child.wait(timeout=5)

    def test_benchmark_attaches_per_operation_sample_evidence(self):
        from contextlib import contextmanager
        events = []
        class Samples:
            def report(self):
                return {"protocol": "omi-linux-workstation-samples/1", "processSamples": 2}
        @contextmanager
        def factory():
            events.append("start")
            try:
                yield Samples()
            finally:
                events.append("stop")
        def request(*args, **kwargs):
            events.append("request")
            return 200, {"content-type": "application/pdf"}, b"%PDF-1.7 fixture"
        with patch.object(publication, "benchmark_resource_snapshot", return_value=self.benchmark_resources()):
            with patch.object(publication, "request", side_effect=request):
                _, _, result = publication.benchmark_operation({}, "/render/pdf", b"{}", "application/json",
                                                               "application/pdf", sampler_factory=factory)
        self.assertEqual(events, ["start", "request", "stop"])
        self.assertEqual(result["samples"]["processSamples"], 2)


    @staticmethod
    def comparison_receipt(sampled=False):
        def op(elapsed, incoming, outgoing):
            result = {"elapsedMs": elapsed, "requestBodyBytes": incoming,
                      "responseBodyBytes": outgoing, "workerElapsedMs": elapsed,
                      "workerNodeCpuMs": 5, "workerNodeRssMiBAtEnd": 99,
                      "availableMiBBefore": 4096, "availableMiBAfter": 4095,
                      "responseSha256": "b" * 64}
            if sampled:
                result["samples"] = {"protocol": "omi-linux-workstation-samples/1",
                    "processSamples": 2, "workspaceScans": 2,
                    "partialOrUnavailableProcessScans": 0, "partialOrUnavailableWorkspaceScans": 0,
                    "sampledPeakSummedRssBytes": 1024, "sampledPeakWorkspaceAllocatedBytes": 512,
                    "sampleLimitReached": False, "samplingIntervalMs": 50}
            return result
        articles = [{"article": i, "firstPage": first, "lastPage": last,
                     "slice": op(20, 200, 30), "inspect": op(10, 30, 40)}
                    for i, (first, last) in enumerate(comparison.RANGES, 1)]
        return {"format": "omi-workstation-publication-smoke/1", "target": "linux-x64",
                "sourceSha": SHA, "candidateManifestSha256": "a" * 64,
                "dependencyManifestSha256": "c" * 64, "pdfRendering": "passed",
                "nodeVersion": "24.24.0", "chromium": {"version": "151.0.0.0",
                    "playwrightVersion": "1.62.1", "executableSha256": "e" * 64},
                "longIssueBenchmark": {"format": publication.LONG_ISSUE_FORMAT,
                    "fixture": "synthetic-fixed-layout-v1", "physicalPages": 74,
                    "articleCount": 8, "syntheticNoteMarkers": 152, "cpuAdmissionDisabled": True,
                    "htmlSha256": "d" * 64, "jobSha256": "f" * 64,
                    "logicalParallelism": 4, "memoryReserveMiB": 256,
                    "sampledProcessTreeAndWorkspace": sampled,
                    "measurements": [{"run": 1, "render": op(700, 100, 200),
                        "inspect": op(60, 200, 50), "articles": articles,
                        "totalOperationElapsedMs": 1000, "totalRequestBodyBytes": 2140,
                        "totalResponseBodyBytes": 810}]}}

    def test_compare_receipt_reconciles_totals_and_discloses_sampling_difference(self):
        old = self.comparison_receipt()
        new = self.comparison_receipt(sampled=True)
        summary = comparison.summarize(old)
        self.assertEqual(summary["medians"]["renderSharePercent"], 70)
        self.assertEqual(summary["medians"]["inspectionElapsedMs"], 140)
        self.assertEqual(summary["medians"]["avoidableSliceInputBytesIfOneUpload"], 1400)
        result = comparison.compare(old, new)
        self.assertTrue(result["descriptiveOnly"])
        self.assertFalse(result["speedupEstablished"])
        self.assertIn("sampledProcessTreeAndWorkspace", result["comparisonLimitations"])
        self.assertNotIn("sampledPeakSummedRssBytes", result["medianDeltas"])
        self.assertEqual(result["candidate"]["medians"]["sampledPeakSummedRssBytes"], 1024)

    def test_compare_rejects_bad_totals_ranges_and_fixture(self):
        old = self.comparison_receipt()
        invalid = self.comparison_receipt()
        invalid["longIssueBenchmark"]["measurements"][0]["totalRequestBodyBytes"] += 1
        with self.assertRaisesRegex(ValueError, "totals"):
            comparison.compare(old, invalid)
        invalid = self.comparison_receipt()
        invalid["longIssueBenchmark"]["measurements"][0]["articles"][0]["lastPage"] = 11
        with self.assertRaisesRegex(ValueError, "ranges"):
            comparison.compare(old, invalid)
        invalid = self.comparison_receipt()
        invalid["longIssueBenchmark"]["jobSha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "inputs differ"):
            comparison.compare(old, invalid)
        invalid = self.comparison_receipt(sampled=True)
        samples = invalid["longIssueBenchmark"]["measurements"][0]["render"]["samples"]
        samples["sampledPeakSummedRssBytes"] = None
        samples["partialOrUnavailableProcessScans"] = 1
        summary = comparison.summarize(invalid)
        self.assertIsNone(summary["medians"]["sampledPeakSummedRssBytes"])
        self.assertEqual(summary["medians"]["operationsWithPartialSamples"], 1)


    def test_smoke_failure_diagnostics_are_allowlisted(self):
        for code in ("PDF_INPUT_UNSAFE", "PDF_RENDERER_UNAVAILABLE", "PDF_RENDER_FAILED"):
            response = (503, {}, json.dumps({"error": {"code": code, "message": "/private/path"}}).encode())
            with self.assertRaisesRegex(ValueError, code) as failure:
                publication.successful(response, "application/pdf")
            self.assertNotIn("/private/path", str(failure.exception))
        response = (503, {}, b'{"error":{"code":"/private/path"}}')
        with self.assertRaises(ValueError) as failure:
            publication.successful(response, "application/pdf")
        self.assertNotIn("/private/path", str(failure.exception))


    def test_batch_fixture_decoder_binds_parent_ranges_and_output_digests(self):
        import struct
        ranges = [{"firstPage":1,"lastPage":2},{"firstPage":3,"lastPage":4}]
        parent = "a"*64
        outputs = [b"%PDF-1.7 first",b"%PDF-1.7 second"]
        payload = bytearray(b"OMISLICE" + struct.pack(">II",2,4) + bytes.fromhex(parent))
        for item, pdf in zip(ranges,outputs):
            payload.extend(struct.pack(">III",item["firstPage"],item["lastPage"],len(pdf)))
            payload.extend(hashlib.sha256(pdf).digest())
        payload.extend(b"".join(outputs))
        self.assertEqual(publication.decode_batch_fixture(bytes(payload),ranges,4,parent),outputs)
        for malformed in (bytes(payload)+b"x",bytes(payload[:-1]),bytes(payload[:-1])+b"x"):
            with self.assertRaises(ValueError):
                publication.decode_batch_fixture(malformed,ranges,4,parent)
        with self.assertRaisesRegex(ValueError,"identity"):
            publication.decode_batch_fixture(bytes(payload),ranges,4,"b"*64)

    def test_summary_reconciles_real_batch_traffic_separately_from_legacy(self):
        receipt = self.comparison_receipt()
        run = receipt["longIssueBenchmark"]["measurements"][0]
        import copy
        extraction = copy.deepcopy(run["render"])
        extraction.update({"requestBodyBytes":200,"responseBodyBytes":640,"elapsedMs":50})
        checked = [{"article":item["article"],"firstPage":item["firstPage"],"lastPage":item["lastPage"],
                    "pdfSha256":"a"*64,"inspect":copy.deepcopy(item["inspect"])} for item in run["articles"]]
        run["batchComparison"] = {"extraction":extraction,"articles":checked,"descriptiveOnly":True,
            "legacySliceRequestBodyBytes":1600,"batchSliceRequestBodyBytes":200,
            "avoidedSliceRequestBodyBytes":1400,"legacySliceElapsedMs":160,"batchSliceElapsedMs":50}
        result=comparison.summarize(receipt)
        self.assertEqual(result["medians"]["measuredAvoidedSliceInputBytes"],1400)
        self.assertEqual(result["medians"]["totalOperationElapsedMs"],1000)
        run["batchComparison"]["avoidedSliceRequestBodyBytes"] += 1
        with self.assertRaisesRegex(ValueError,"totals"):
            comparison.summarize(receipt)


    @staticmethod
    def render_timing_fixture(**overrides):
        return {"protocol":"omi-render-phases/1","validationMs":1,"versionCheckMs":0,
                "inputStagingMs":1,"cliBuildMs":6,"outputReadMs":1,"cleanupMs":1,
                "totalMs":10,"versionPromiseReused":True,**overrides}

    def test_renderer_phase_timing_is_bounded_reconciled_and_content_free(self):
        timing = self.render_timing_fixture()
        raw = json.dumps({**timing,"privatePath":"/private/test"})
        self.assertEqual(publication.parse_render_timing({"x-omi-render-timing":raw}), timing)
        for changes in ({"protocol":"wrong"},{"cliBuildMs":-1},{"totalMs":1000},
                        {"versionPromiseReused":"yes"},{"cleanupMs":True}):
            with self.assertRaises(ValueError):
                publication.parse_render_timing({"x-omi-render-timing":
                    json.dumps(self.render_timing_fixture(**changes))})
        with self.assertRaises(ValueError):
            publication.parse_render_timing({})
        with self.assertRaises(ValueError):
            publication.parse_render_timing({"x-omi-render-timing":"x"*1025})

    def test_render_phase_timing_is_collected_and_summarized_separately(self):
        timing = self.render_timing_fixture()
        headers = {"content-type":"application/pdf","x-omi-render-timing":json.dumps(timing)}
        with patch.object(publication,"benchmark_resource_snapshot",return_value=self.benchmark_resources()):
            with patch.object(publication,"request",return_value=(200,headers,b"%PDF-1.7 fixture")):
                _,_,result=publication.benchmark_operation({}, "/render/pdf", b"{}", "application/json", "application/pdf")
        self.assertEqual(result["renderTiming"],timing)
        old=self.comparison_receipt()
        new=self.comparison_receipt()
        new["longIssueBenchmark"]["measurements"][0]["render"]["renderTiming"]=timing
        summary=comparison.summarize(new)
        self.assertEqual(summary["medians"]["renderCliBuildMs"],6)
        self.assertEqual(summary["medians"]["renderProfileTotalMs"],10)
        self.assertIn("renderPhaseCoverageDiffers",comparison.compare(old,new)["comparisonLimitations"])
        self.assertFalse(comparison.compare(old,new)["speedupEstablished"])
        timing["cliBuildMs"]=1000
        with self.assertRaisesRegex(ValueError,"does not reconcile"):
            comparison.summarize(new)


if __name__ == "__main__":
    unittest.main()
