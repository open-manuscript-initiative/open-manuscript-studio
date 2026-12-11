import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

MODULE = Path(__file__).resolve().parents[1] / "scripts" / "workstation-runtime-candidate.py"
spec = importlib.util.spec_from_file_location("workstation_runtime_candidate", MODULE)
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)
SHA = "a" * 40


class CandidateTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.module = self.root / "workstation.mjs"
        self.module.write_bytes(b"// synthetic worker")

    def archive(self, target, linked=False, duplicate=False):
        version, base, name, _ = runtime.load_pin(target)
        path = self.root / name
        if target == "windows-x64":
            with zipfile.ZipFile(path, "w") as archive:
                archive.writestr(base + "/node.exe", b"synthetic exe")
                archive.writestr(base + "/LICENSE", b"synthetic notice")
                archive.writestr("../outside", b"never extracted")
        else:
            with tarfile.open(path, "w:xz") as archive:
                for name_, payload in [(base + "/bin/node", b"synthetic node"),
                                       (base + "/LICENSE", b"synthetic notice"),
                                       ("../outside", b"never extracted")]:
                    item = tarfile.TarInfo(name_)
                    item.size = len(payload)
                    if linked and name_.endswith("/bin/node"):
                        item.type = tarfile.SYMTYPE
                        item.linkname = "/outside"
                        item.size = 0
                        archive.addfile(item)
                    else:
                        archive.addfile(item, io.BytesIO(payload))
                    if duplicate and name_.endswith("/bin/node"):
                        archive.addfile(item, io.BytesIO(payload))
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        return path, (version, base, name, digest)

    def test_exact_pins_cover_current_desktop_targets(self):
        for target in runtime.TARGETS:
            version, _, name, digest = runtime.load_pin(target)
            self.assertEqual(version, "24.24.0")
            self.assertIn(version, name)
            self.assertRegex(digest, r"^[a-f0-9]{64}$")

    def test_stage_and_verify_tar_and_zip(self):
        for target in ("linux-x64", "windows-x64"):
            with self.subTest(target=target):
                archive, pin = self.archive(target)
                out = self.root / target
                with patch.object(runtime, "load_pin", return_value=pin):
                    manifest = runtime.stage(target, self.module, out, SHA, archive)
                    self.assertFalse(manifest["distributionReady"])
                    self.assertFalse(manifest["vendorArchive"]["signatureVerified"])
                    self.assertEqual(manifest["approval"], "pending")
                    actual, node = runtime.verify_staged(out, target, SHA)
                    self.assertEqual(actual, manifest)
                    self.assertTrue(node.is_file())
                    self.assertFalse((out / "outside").exists())
                    self.assertFalse((self.root / "outside").exists())
                    with self.assertRaises(FileExistsError):
                        runtime.stage(target, self.module, out, SHA, archive)
                    with self.assertRaises(ValueError):
                        runtime.verify_staged(out, target, "b" * 40)
                    (out / "extra").write_text("extra")
                    with self.assertRaisesRegex(ValueError, "file set"):
                        runtime.verify_staged(out, target, SHA)
                    (out / "extra").unlink()
                    node.write_bytes(b"tampered")
                    with self.assertRaisesRegex(ValueError, "hash mismatch"):
                        runtime.verify_staged(out, target, SHA)

    def test_bad_archive_hash_never_creates_output(self):
        archive, _ = self.archive("linux-x64")
        out = self.root / "bad"
        with self.assertRaisesRegex(ValueError, "archive hash mismatch"):
            runtime.stage("linux-x64", self.module, out, SHA, archive)
        self.assertFalse(out.exists())

    def test_linked_or_duplicate_member_refused_even_with_test_pin(self):
        for linked, duplicate in [(True, False), (False, True)]:
            archive, pin = self.archive("linux-x64", linked, duplicate)
            out = self.root / "rejected"
            with patch.object(runtime, "load_pin", return_value=pin):
                with self.assertRaisesRegex(ValueError, "linked|duplicate"):
                    runtime.stage("linux-x64", self.module, out, SHA, archive)
            self.assertFalse(out.exists())

    def test_readiness_accepts_only_bounded_exact_code(self):
        import queue
        code = b"a" * 64
        result = queue.Queue()
        runtime.readiness_reader(io.BytesIO(b"ready\nSession pairing code: " + code + b"\n"), result)
        self.assertEqual(result.get_nowait(), code.decode())
        runtime.readiness_reader(io.BytesIO(b"x" * 4097 + b"\nSession pairing code: " + code + b"\n"), result)
        self.assertIsNone(result.get_nowait())


if __name__ == "__main__":
    unittest.main()
