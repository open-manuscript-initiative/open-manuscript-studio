"""Synthetic bridge tests, not callas or ISO qualification."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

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


if __name__ == "__main__":
    unittest.main()
