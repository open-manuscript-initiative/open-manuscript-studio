import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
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


if __name__ == "__main__":
    unittest.main()
