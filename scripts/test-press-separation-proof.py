#!/usr/bin/env python3
"""Synthetic proof evidence; no manuscript or live worker is contacted."""
import importlib.util
import pathlib
import tempfile
import unittest

import pikepdf
from PIL import Image

SPEC = importlib.util.spec_from_file_location("proof", pathlib.Path(__file__).with_name("press-separation-proof.py"))
proof = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(proof)
PROFILE = pathlib.Path("/usr/share/color/icc/ghostscript/default_cmyk.icc")


def specimen(path, icc, spot=False):
    with pikepdf.Pdf.new() as pdf:
        page = pdf.add_blank_page(page_size=(144, 144))
        page.obj["/Contents"] = pdf.make_stream(b"1 0 0 0 k 0 0 72 144 re f\n0 1 1 1 k 72 0 72 144 re f\n")
        if spot:
            page.obj["/Resources"] = pikepdf.Dictionary({"/ColorSpace": pikepdf.Dictionary({
                "/CS1": pikepdf.Array([pikepdf.Name("/Separation"), pikepdf.Name("/OMI Red"),
                    pikepdf.Name("/DeviceCMYK"), pikepdf.Dictionary({
                        "/FunctionType": 2, "/Domain": [0, 1], "/C0": [0, 0, 0, 0],
                        "/C1": [0, 1, 1, 0], "/N": 1,
                    })])
            })})
            page.obj["/Contents"] = pdf.make_stream(b"/CS1 cs 1 scn 0 0 72 144 re f\n")
        profile = pdf.make_stream(icc)
        profile["/N"] = 4
        pdf.Root["/OutputIntents"] = pikepdf.Array([pikepdf.Dictionary({
            "/Type": pikepdf.Name("/OutputIntent"), "/S": pikepdf.Name("/GTS_PDFX"),
            "/OutputConditionIdentifier": "Synthetic CMYK test", "/DestOutputProfile": profile,
        })])
        pdf.save(path)


class ProofTests(unittest.TestCase):
    def test_spot_output_identity_and_budget(self):
        self.assertEqual(proof.spot_outputs({"page(OMI Red).tif"}), [
            ("page(OMI Red).tif", {"name": "OMI Red", "artifact": "spot-01.png"})
        ])
        for invalid in [{"page(../bad).tif"}, {"page( cyan).tif"}, {"page(All).tif"},
                        {"page(Red).tif", "page(red).tif"},
                        {f"page(Spot {i}).tif" for i in range(9)}]:
            with self.assertRaises(ValueError):
                proof.spot_outputs(invalid)

    def test_actual_spot_separation(self):
        icc = PROFILE.read_bytes()
        with tempfile.TemporaryDirectory() as root:
            directory = pathlib.Path(root)
            pdf, out = directory / "spot.pdf", directory / "proof"
            specimen(pdf, icc, spot=True)
            report = proof.run_proof(pdf, out, 1, proof.sha(pdf.read_bytes()), proof.sha(icc), 1, 250)
            self.assertEqual(report["protocol"], "omi-press-proof-pilot/2")
            self.assertEqual(report["spotPlates"], [{"name": "OMI Red", "artifact": "spot-01.png"}])
            self.assertEqual(report["additionalSeparationCount"], 1)
            self.assertEqual(report["processTacMaximumPercent"], 0)
            self.assertEqual(report["rgbProof"], "not-run-spot-inks")
            with Image.open(out / "spot-01.png") as plate:
                self.assertEqual(plate.getpixel((40,60)), 0)
                self.assertEqual(plate.getpixel((150,60)), 255)
            self.assertEqual(report["artifacts"]["spot-01.png"], proof.sha((out / "spot-01.png").read_bytes()))
            self.assertFalse((out / "icc-relative.png").exists())

    def test_overprint_and_knockout_preserve_distinct_process_coverage(self):
        icc = PROFILE.read_bytes()
        with tempfile.TemporaryDirectory() as root:
            directory = pathlib.Path(root)
            pdf, out = directory / "overprint.pdf", directory / "proof"
            specimen(pdf, icc)
            with pikepdf.Pdf.open(pdf, allow_overwriting_input=True) as doc:
                page = doc.pages[0]
                page.obj["/Resources"] = pikepdf.Dictionary({"/ExtGState": pikepdf.Dictionary({
                    "/On": pikepdf.Dictionary({"/OP": True, "/op": True, "/OPM": 1}),
                    "/Off": pikepdf.Dictionary({"/OP": False, "/op": False, "/OPM": 0}),
                })})
                page.obj["/Contents"] = doc.make_stream(
                    b"1 0 0 0 k 0 0 144 144 re f\n"
                    b"q /On gs 0 1 0 0 k 0 0 72 144 re f Q\n"
                    b"q /Off gs 0 1 0 0 k 72 0 72 144 re f Q\n"
                )
                doc.save(pdf)
            proof.run_proof(pdf, out, 1, proof.sha(pdf.read_bytes()), proof.sha(icc), 0, 250)
            with Image.open(out / "cyan.png") as cyan, Image.open(out / "magenta.png") as magenta:
                self.assertEqual((cyan.getpixel((40,60)), magenta.getpixel((40,60))), (0,0))
                self.assertEqual((cyan.getpixel((150,60)), magenta.getpixel((150,60))), (255,0))
            original_hash = proof.sha(pdf.read_bytes())
            comparison = directory / "comparison"
            report = proof.run_overprint_comparison(pdf, comparison, 1, original_hash, proof.sha(icc), 0, 250)
            self.assertEqual(proof.sha(pdf.read_bytes()), original_hash)
            self.assertEqual(report["pdfSha256"], original_hash)
            self.assertNotEqual(report["alternatePdfSha256"], original_hash)
            self.assertEqual(report["modifiedGraphicsStates"], 1)
            self.assertEqual(report["changedPixels"], 192 * 96)
            self.assertEqual(report["channels"]["cyan"]["changedPixels"], 192 * 96)
            self.assertEqual(report["channels"]["cyan"]["maxAbsoluteSampleDelta"], 255)
            self.assertEqual(report["channels"]["magenta"]["changedPixels"], 0)
            with Image.open(comparison / "disabled-cyan.png") as cyan:
                self.assertEqual(cyan.getpixel((40,60)), 255)
                self.assertEqual(cyan.getpixel((150,60)), 255)
            with Image.open(comparison / "overprint-changed-mask.png") as mask:
                self.assertEqual(mask.getpixel((40,60)), 255)
                self.assertEqual(mask.getpixel((150,60)), 0)
            for name, digest in report["artifacts"].items():
                self.assertEqual(proof.sha((comparison / name).read_bytes()), digest)
            with self.assertRaises(ValueError):
                proof.run_overprint_comparison(pdf, directory / "bad", 1, original_hash, proof.sha(icc), 1, 250)
            self.assertFalse((directory / "bad").exists())

    def test_exact_process_coverage(self):
        planes = [Image.frombytes("L", (2,1), values) for values in
                  (bytes([0,255]), bytes([255,0]), bytes([255,0]), bytes([255,0]))]
        heat, mask, maximum, above = proof.process_coverage(planes, 250)
        self.assertEqual(list(heat.getdata()), [64,191])
        self.assertEqual(list(mask.getdata()), [0,255])
        self.assertEqual(maximum, 300)
        self.assertEqual(above, 1)
        self.assertEqual(proof.process_coverage(planes, 300)[3], 0)

    def test_real_render_and_hash_binding(self):
        icc = PROFILE.read_bytes()
        with tempfile.TemporaryDirectory() as root:
            directory = pathlib.Path(root)
            pdf, out = directory / "fixture.pdf", directory / "proof"
            specimen(pdf, icc)
            pdf_hash, icc_hash = proof.sha(pdf.read_bytes()), proof.sha(icc)
            with self.assertRaises(ValueError):
                proof.run_proof(pdf, out, 1, "0"*64, icc_hash, 0, 250)
            self.assertFalse(out.exists())
            with self.assertRaises(ValueError):
                proof.run_proof(pdf, out, 1, pdf_hash, "0"*64, 0, 250)
            self.assertFalse(out.exists())
            with self.assertRaises(ValueError):
                proof.run_proof(pdf, out, 2, pdf_hash, icc_hash, 0, 250)
            self.assertFalse(out.exists())
            report = proof.run_proof(pdf, out, 1, pdf_hash, icc_hash, 0, 250)
            self.assertEqual(report["pdfSha256"], pdf_hash)
            self.assertEqual(report["iccSha256"], icc_hash)
            self.assertEqual(report["rgbProof"], "rendered")
            self.assertEqual(report["processTacMaximumPercent"], 300)
            self.assertEqual(report["width"], 192)
            self.assertEqual(report["height"], 192)
            with Image.open(out / "cyan.png") as cyan:
                self.assertEqual(cyan.getpixel((40,60)), 0)
                self.assertEqual(cyan.getpixel((150,60)), 255)
            with Image.open(out / "process-over-limit.png") as mask:
                self.assertEqual(mask.getpixel((40,60)), 0)
                self.assertEqual(mask.getpixel((150,60)), 255)
            for name, digest in report["artifacts"].items():
                self.assertEqual(proof.sha((out / name).read_bytes()), digest)
            for name in ("icc-relative.png", "icc-absolute.png"):
                with Image.open(out / name) as rgb:
                    self.assertEqual(rgb.mode, "RGB")
                    self.assertTrue(rgb.info.get("icc_profile"))
            with self.assertRaises(ValueError):
                proof.run_proof(pdf, out, 1, pdf_hash, icc_hash, 0, 250)
            spot = directory / "spot"
            # A document-wide spot declaration suppresses a misleading
            # CMYK-only RGB composite even on a process-only page.
            report = proof.run_proof(pdf, spot, 1, pdf_hash, icc_hash, 1, 250)
            self.assertEqual(report["rgbProof"], "not-run-spot-inks")
            self.assertFalse((spot / "icc-relative.png").exists())
            self.assertTrue((spot / "cyan.png").exists())


if __name__ == "__main__":
    unittest.main()
