"""Synthetic fixtures verify only the partial OMI checks, not ISO conformity."""
import hashlib
import json
import os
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
            # Real redistributable test profile supplied by the CI Ghostscript
            # installation; the PDF itself remains a synthetic specimen.
            icc = bytearray(Path(os.environ.get("OMI_TEST_CMYK_ICC",
                "/usr/share/color/icc/ghostscript/default_cmyk.icc")).read_bytes())
            if defect == "icc":
                icc[128:132] = b"\x00\x00\x00\x00"
            stream = pdf.make_stream(bytes(icc))
            stream.N = 4
            pdf.Root.OutputIntents = pikepdf.Array([pikepdf.Dictionary(
                S=pikepdf.Name("/GTS_PDFX"), OutputConditionIdentifier="Test CMYK",
                DestOutputProfile=stream)])
            if defect == "rgb":
                page.obj.Contents = pdf.make_stream(b"1 0 0 rg 10 10 20 20 re f")
            if defect == "form-rgb":
                form = pdf.make_stream(b"0 1 0 RG 0 0 m 10 10 l S")
                form.Subtype = pikepdf.Name("/Form")
                form.BBox = pikepdf.Array([0, 0, 20, 20])
                form.Resources = pikepdf.Dictionary()
                page.obj.Resources = pikepdf.Dictionary(XObject=pikepdf.Dictionary(Fm=form))
                page.obj.Contents = pdf.make_stream(b"/Fm Do")
            if defect in ("alpha", "bad-alpha"):
                state = pikepdf.Dictionary(ca=0.5 if defect == "alpha" else 1.5)
                page.obj.Resources = pikepdf.Dictionary(ExtGState=pikepdf.Dictionary(GS=state))
                page.obj.Contents = pdf.make_stream(b"/GS gs 10 10 20 20 re f")
            if defect in ("metrics", "metrics-flate"):
                image = pdf.make_stream(bytes([255, 255, 128, 0] * 4))
                image.Type = pikepdf.Name("/XObject")
                image.Subtype = pikepdf.Name("/Image")
                image.Width = image.Height = 2
                image.BitsPerComponent = 8
                image.ColorSpace = pikepdf.Name("/DeviceCMYK")
                form = pdf.make_stream(b"q 36 0 0 36 0 0 cm /Im Do Q")
                form.Subtype = pikepdf.Name("/Form")
                form.BBox = pikepdf.Array([0, 0, 36, 36])
                form.Resources = pikepdf.Dictionary(XObject=pikepdf.Dictionary(Im=image))
                page.obj.Resources = pikepdf.Dictionary(XObject=pikepdf.Dictionary(Fm=form),
                    ExtGState=pikepdf.Dictionary(GS=pikepdf.Dictionary(OP=True, OPM=1)))
                page.obj.Contents = pdf.make_stream(b"0.8 0.9 1 0.5 k /GS gs q 2 0 0 2 0 0 cm /Fm Do Q")
            if defect == "boxes":
                page.obj.TrimBox = pikepdf.Array([0, 0, 200, 300])
            if defect == "intent":
                del pdf.Root["/OutputIntents"]
            if defect == "missing-type3-glyphs":
                page.obj.Resources = pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=pdf.make_indirect(
                    pikepdf.Dictionary(Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type3, CharProcs=pikepdf.Dictionary()))))
            if defect == "font":
                page.obj.Resources = pikepdf.Dictionary(Font=pikepdf.Dictionary(
                    F1=pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name("/Font"),
                        Subtype=pikepdf.Name("/Type1"), BaseFont=pikepdf.Name("/Helvetica")))))
            if defect == "attachment":
                pdf.attachments["test.txt"] = b"test"
            pdf.save(path, compress_streams=defect != "metrics", **({"encryption": pikepdf.Encryption(owner="owner", user="secret", R=6)}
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

    def test_profile_specific_color_and_transparency(self):
        for defect, check in (("rgb", "color-spaces"), ("form-rgb", "color-spaces"),
                              ("alpha", "transparency")):
            with self.subTest(defect=defect):
                self.run_check(self.fixture("pdfx-1a", defect), "pdfx-1a", 1, check)
                self.run_check(self.fixture("pdfx-4", defect), "pdfx-4", 0)
        self.run_check(self.fixture("pdfx-4", "bad-alpha"), "pdfx-4", 1, "transparency")

    def test_invalid_icc_tag_table(self):
        self.run_check(self.fixture(defect="icc"), "pdfx-4", 1, "icc-transform")

    def test_production_observations(self):
        value = self.run_check(self.fixture(defect="metrics"), "pdfx-4", 0)
        m = value["productionMetrics"]
        self.assertEqual(m["scope"], "observations")
        self.assertEqual(m["maxExplicitVectorCmykPercent"], 320)
        self.assertEqual(m["imagePlacementCount"], 1)
        self.assertEqual(m["minImageAxisDpi"], 2)
        self.assertEqual(m["sampledCmykImageCount"], 1)
        self.assertAlmostEqual(m["maxSampledCmykPercent"], 250.196, places=3)
        self.assertEqual(m["overprintStateCount"], 1)
        self.assertEqual(m["invalidOverprintStateCount"], 0)

    def test_flate_production_observations(self):
        value = self.run_check(self.fixture(defect="metrics-flate"), "pdfx-4", 0)
        m = value["productionMetrics"]
        self.assertEqual(m["sampledCmykImageCount"], 1)
        self.assertAlmostEqual(m["maxSampledCmykPercent"], 250.196, places=3)

    def test_wrong_profile(self):
        self.run_check(self.fixture(), "pdfx-1a", 1, "identification")

    def test_defects(self):
        for defect, check in (("boxes", "page-boxes"), ("intent", "output-intent"),
                              ("font", "font-programs"), ("missing-type3-glyphs", "font-programs"),
                              ("attachment", "attachments"),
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
