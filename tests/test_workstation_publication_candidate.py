import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
import zipfile
from unittest.mock import patch

MODULE = Path(__file__).resolve().parents[1] / "scripts" / "workstation-publication-candidate.py"
spec = importlib.util.spec_from_file_location("publication_candidate", MODULE)
publication = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publication)
runtime = publication.runtime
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


if __name__ == "__main__":
    unittest.main()
