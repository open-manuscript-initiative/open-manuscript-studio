"""Synthetic bridge tests, not callas or ISO qualification."""
import importlib.util
from contextlib import contextmanager
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import sys

spec = importlib.util.spec_from_file_location("callas", Path(__file__).with_name("callas-pdfx-validator.py"))
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


class CallasBridgeTests(unittest.TestCase):
    def run_case(self, mode, accepted=False):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            pdf = root / "publication.pdf"
            pdf.write_bytes(b"%PDF-1.4\nsynthetic\n")
            profile = root / "test.kfpx"
            profile.write_text("synthetic")
            binary = root / "fake"
            binary.write_text("""#!/usr/bin/python3
import pathlib, sys
if sys.argv[1] == '--version':
    print('Synthetic 1.0')
    sys.exit(0)
mode = """ + repr(mode) + """
p = pathlib.Path(sys.argv[-1])
if mode == 'mutate':
    p.chmod(0o600)
    p.write_bytes(b'changed')
if mode == 'output':
    p.with_name('fixed.pdf').write_bytes(b'fixed')
if mode != 'missing':
    p.with_suffix('.xml').write_text('<report/>' if mode != 'malformed' else '<')
sys.exit(int(mode) if mode.isdigit() else 0)
""")
            binary.chmod(0o700)
            report = root / "validation.json"
            if accepted:
                adapter.validate(binary, profile, "Synthetic 1.0", "pdfx-4", pdf, report)
                self.assertEqual(json.loads(report.read_text()), {
                    "valid": True, "standard": "pdfx-4", "sha256": adapter.digest(pdf, adapter.PDF_LIMIT),
                    "name": "callas pdfToolbox CLI", "version": "Synthetic 1.0"})
            else:
                with self.assertRaises(Exception):
                    adapter.validate(binary, profile, "Synthetic 1.0", "pdfx-4", pdf, report)
                self.assertFalse(report.exists())
            self.assertEqual(pdf.read_bytes(), b"%PDF-1.4\nsynthetic\n")

    def test_clean(self):
        self.run_case("0", accepted=True)

    def test_reject_findings_fixups_and_failures(self):
        for mode in ("1", "2", "3", "5", "6", "7", "8", "100", "missing", "malformed", "mutate", "output"):
            with self.subTest(mode=mode):
                self.run_case(mode)


@contextmanager
def installed_fixture(mode="0", sample=True):
    """Synthetic installed vendor and profiles; not standard-conforming PDFs.

    Temporary-directory fixtures cannot meet the production root-owned ancestor
    rule. Only that trust check is replaced here; pinning/version/real processes,
    file copying, exact reports and specimen immutability remain exercised.
    """
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        binary = root / "vendor"
        calls = root / "calls.jsonl"
        binary.write_text("""#!/usr/bin/python3
import json, pathlib, sys
with pathlib.Path(""" + repr(str(calls)) + """).open('a') as out:
    out.write(json.dumps(sys.argv[1:]) + '\\n')
if sys.argv[1] == '--version':
    print('Synthetic 1.0')
    sys.exit(0)
mode = """ + repr(mode) + """
p = pathlib.Path(sys.argv[-1])
if mode == 'mutate':
    p.chmod(0o600)
    p.write_bytes(b'changed')
if mode != 'missing':
    p.with_suffix('.xml').write_text('<report/>' if mode != 'malformed' else '<')
sys.exit(int(mode) if mode.isdigit() else 0)
""")
        binary.chmod(0o700)
        profile = root / "check.kfpx"
        profile.write_bytes(b"synthetic check-only profile")
        specimen = root / "approved.pdf"
        specimen.write_bytes(b"%PDF-1.6\nsynthetic specimen, not ISO qualified\n")
        entry = {"path": str(profile), "sha256": adapter.digest(profile, 4096),
                 "edition": adapter.EDITIONS["pdfx-4"], "qualified": True}
        if sample:
            entry["sample"] = {"path": str(specimen), "sha256": adapter.digest(specimen, 4096)}
        config = root / "config.json"
        cfg = {"binary": {"path": str(binary), "sha256": adapter.digest(binary, 65536)},
               "version": "Synthetic 1.0", "profiles": {"pdfx-4": entry}}
        config.write_text(json.dumps(cfg))
        with patch.object(adapter, "CONFIG", config), patch.object(adapter, "trusted_file", lambda path: path):
            yield root, cfg, config, specimen, calls


class CallasConnectionTests(unittest.TestCase):
    def test_probe_runs_version_only_and_returns_no_paths_or_sample_bytes(self):
        with installed_fixture() as (root, cfg, _, _, calls):
            target = root / "probe.json"
            adapter.connection_report(target)
            report = json.loads(target.read_text())
            self.assertEqual(report, {
                "protocol": "omi-press-validator-adapter/1", "action": "inspect", "status": "available",
                "engine": {"name": "callas pdfToolbox CLI", "version": "Synthetic 1.0"},
                "profiles": [{"standard": "pdfx-4", "sha256": cfg["profiles"]["pdfx-4"]["sha256"], "sampleConfigured": True}],
            })
            self.assertEqual(calls.read_text().splitlines(), ['["--version"]'])
            self.assertNotIn(str(root), target.read_text())
            self.assertNotIn("synthetic specimen", target.read_text())

    def test_sample_executes_real_adapter_and_preserves_approved_sample(self):
        with installed_fixture() as (root, cfg, _, specimen, calls):
            target = root / "test.json"
            before = specimen.read_bytes()
            adapter.connection_report(target, "pdfx-4")
            report = json.loads(target.read_text())
            self.assertEqual(report["status"], "sample-passed")
            self.assertEqual(report["action"], "test")
            self.assertEqual(report["standard"], "pdfx-4")
            self.assertEqual(report["sample"], {"standard": "pdfx-4", "sha256": cfg["profiles"]["pdfx-4"]["sample"]["sha256"], "status": "passed"})
            self.assertEqual(specimen.read_bytes(), before)
            invocations = [json.loads(line) for line in calls.read_text().splitlines()]
            self.assertEqual(len(invocations), 3)
            self.assertTrue(invocations[-1][0].startswith("--report=XML,ALWAYS,NONE,PATH="))
            self.assertNotEqual(invocations[-1][-1], str(specimen))
            self.assertEqual(list(root.glob("callas-*")), [])

    def test_missing_sample_is_explicit_and_never_runs_profile(self):
        with installed_fixture(sample=False) as (root, _, _, _, calls):
            target = root / "test.json"
            adapter.connection_report(target, "pdfx-4")
            report = json.loads(target.read_text())
            self.assertEqual(report["status"], "sample-not-configured")
            self.assertFalse(report["profiles"][0]["sampleConfigured"])
            self.assertNotIn("sample", report)
            self.assertEqual(calls.read_text().splitlines(), ['["--version"]'])

    def test_vendor_findings_failures_and_mutations_never_become_sample_pass(self):
        for mode in ("1", "2", "100", "mutate", "missing", "malformed"):
            with self.subTest(mode=mode), installed_fixture(mode) as (root, _, _, specimen, _):
                target = root / "test.json"
                before = specimen.read_bytes()
                adapter.connection_report(target, "pdfx-4")
                report = json.loads(target.read_text())
                self.assertEqual(report["status"], "sample-failed")
                self.assertEqual(report["sample"]["status"], "failed")
                self.assertEqual(specimen.read_bytes(), before)
                self.assertEqual(list(root.glob("callas-*")), [])

    def test_changed_version_or_pins_and_unqualified_profile_are_unavailable(self):
        for mutation in ("version", "binary", "profile", "sample", "edition", "qualified", "unsupported"):
            with self.subTest(mutation=mutation), installed_fixture() as (root, cfg, config, _, _):
                entry = cfg["profiles"]["pdfx-4"]
                if mutation == "version":
                    cfg["version"] = "Synthetic 2.0"
                elif mutation == "binary":
                    cfg["binary"]["sha256"] = "0" * 64
                elif mutation == "profile":
                    entry["sha256"] = "0" * 64
                elif mutation == "sample":
                    entry["sample"]["sha256"] = "0" * 64
                elif mutation == "edition":
                    entry["edition"] = "ISO wrong edition"
                elif mutation == "qualified":
                    entry["qualified"] = False
                else:
                    cfg["profiles"]["pdfx-4p"] = cfg["profiles"].pop("pdfx-4")
                config.write_text(json.dumps(cfg))
                target = root / "probe.json"
                with self.assertRaises(Exception):
                    adapter.connection_report(target)
                self.assertFalse(target.exists())

    def test_sample_path_is_trusted_and_pinned(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "sample.pdf"
            path.write_bytes(b"%PDF-1.6\n")
            with self.assertRaises(ValueError):
                adapter.trusted_file(path)  # /tmp is not a trusted ancestor.
            with self.assertRaises(ValueError):
                adapter.trusted_file(Path("relative.pdf"))
            link = path.with_name("linked.pdf")
            link.symlink_to(path)
            with self.assertRaises(ValueError):
                adapter.trusted_file(link)

    def test_legacy_pdf_contract_accepts_optional_sample_and_keeps_same_report(self):
        with installed_fixture() as (root, _, _, specimen, _):
            binary, profile, version = adapter.load_config("pdfx-4")
            target = root / "validation.json"
            adapter.validate(binary, profile, version, "pdfx-4", specimen, target)
            self.assertEqual(set(json.loads(target.read_text())), {"valid", "standard", "sha256", "name", "version"})

    def test_unknown_standard_or_existing_report_is_rejected(self):
        with installed_fixture() as (root, _, _, _, _):
            target = root / "test.json"
            with self.assertRaises(ValueError):
                adapter.connection_report(target, "pdfx-1a")
            self.assertFalse(target.exists())
            target.write_text("existing")
            with self.assertRaises(FileExistsError):
                adapter.connection_report(target)
            self.assertEqual(target.read_text(), "existing")

    def test_command_line_modes_remain_distinct(self):
        with installed_fixture() as (root, _, _, specimen, _):
            for arguments, expected in (
                (["--probe", str(root / "probe.json")], "available"),
                (["--test", "pdfx-4", str(root / "sample.json")], "sample-passed"),
                (["pdfx-4", str(specimen), str(root / "legacy.json")], None),
            ):
                with patch.object(sys, "argv", ["callas-pdfx-validator.py", *arguments]):
                    self.assertEqual(adapter.main(), 0)
                report = json.loads(Path(arguments[-1]).read_text())
                if expected:
                    self.assertEqual(report["status"], expected)
                    self.assertNotIn("valid", report)
                else:
                    self.assertTrue(report["valid"])
                    self.assertNotIn("status", report)


if __name__ == "__main__":
    unittest.main()
