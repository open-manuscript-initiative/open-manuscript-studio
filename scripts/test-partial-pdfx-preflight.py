"""Synthetic fixtures verify only the partial OMI checks, not ISO conformity."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import pikepdf

SCRIPT = Path(__file__).with_name("partial-pdfx-preflight.py")


class PartialPreflightTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)

    def fixture(self, standard="pdfx-4", defect=None):
        path = self.directory / "fixture.pdf"
        with pikepdf.Pdf.new() as pdf:
            page = pdf.add_blank_page(page_size=(200, 300))
            page.obj.TrimBox = pikepdf.Array([10, 10, 190, 290])
            page.obj.BleedBox = pikepdf.Array([5, 5, 195, 295])
            pdf.docinfo["/GTS_PDFXVersion"] = ("PDF/X-4" if standard == "pdfx-4" else "PDF/X-1:2001")
            if standard == "pdfx-1a":
                pdf.docinfo["/GTS_PDFXConformance"] = "PDF/X-1a:2001"
            pdf.docinfo["/Trapped"] = pikepdf.Name("/False")
            # Deliberately only a synthetic ICC header. A passing fixture is
            # not a valid color profile or certified PDF/X specimen.
            icc = bytearray(132)
            icc[:4] = len(icc).to_bytes(4, "big")
            icc[12:20] = b"prtrCMYK"
            icc[36:40] = b"acsp"
            stream = pdf.make_stream(bytes(icc))
            stream.N = 4
            pdf.Root.OutputIntents = pikepdf.Array([pikepdf.Dictionary(
                S=pikepdf.Name("/GTS_PDFX"), OutputConditionIdentifier="Test CMYK",
                DestOutputProfile=stream)])
            if defect == "boxes":
                page.obj.TrimBox = pikepdf.Array([0, 0, 200, 300])
            if defect == "intent":
                del pdf.Root["/OutputIntents"]
            if defect == "font":
                page.obj.Resources = pikepdf.Dictionary(Font=pikepdf.Dictionary(
                    F1=pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name("/Font"),
                        Subtype=pikepdf.Name("/Type1"), BaseFont=pikepdf.Name("/Helvetica")))))
            if defect == "attachment":
                pdf.attachments["test.txt"] = b"test"
            pdf.save(path, **({"encryption": pikepdf.Encryption(owner="owner", user="secret", R=6)}
                             if defect == "encrypted" else {}))
        return path

    def run_check(self, path, standard, expected_exit, expected_check=None):
        original = path.read_bytes()
        report = self.directory / "report.json"
        report.unlink(missing_ok=True)
        result = subprocess.run([sys.executable, str(SCRIPT), standard, str(path), str(report)],
                                capture_output=True, timeout=30)
        self.assertEqual(result.returncode, expected_exit, result.stderr)
        self.assertEqual(path.read_bytes(), original)
        value = json.loads(report.read_text())
        self.assertEqual(value["scope"], "partial")
        self.assertEqual(value["sha256"], hashlib.sha256(original).hexdigest())
        self.assertNotIn("valid", value)
        if expected_check:
            self.assertEqual(value["checks"][expected_check], "failed")
        return value

    def test_both_targets(self):
        for standard in ("pdfx-4", "pdfx-1a"):
            with self.subTest(standard=standard):
                self.assertEqual(self.run_check(self.fixture(standard), standard, 0)["status"], "passed")

    def test_wrong_profile(self):
        self.run_check(self.fixture(), "pdfx-1a", 1, "identification")

    def test_defects(self):
        for defect, check in (("boxes", "page-boxes"), ("intent", "output-intent"),
                              ("font", "font-programs"), ("attachment", "attachments"),
                              ("encrypted", "encryption")):
            with self.subTest(defect=defect):
                self.run_check(self.fixture(defect=defect), "pdfx-4", 1, check)

    def test_corrupt_pdf(self):
        path = self.directory / "broken.pdf"
        path.write_bytes(b"%PDF-1.6\ninvalid")
        self.run_check(path, "pdfx-4", 1, "syntax")

    def test_same_report_path_cannot_overwrite(self):
        path = self.fixture()
        before = path.read_bytes()
        result = subprocess.run([sys.executable, str(SCRIPT), "pdfx-4", str(path), str(path)],
                                capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(path.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
