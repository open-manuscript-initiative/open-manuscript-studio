#!/usr/bin/env python3
"""Controls for the pixel oracle, including deliberately damaged artwork."""
import unittest
import shutil
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject

from check_visual import compare_images, inspect_visual


def specimen():
    image = Image.new("RGB", (200, 200), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((30, 30, 170, 170), fill=(30, 65, 110))
    draw.ellipse((70, 65, 130, 135), fill="white")
    return image


class VisualOracleTests(unittest.TestCase):
    def test_identical_artwork_passes(self):
        evidence = compare_images(specimen(), specimen(), False)
        self.assertEqual(evidence["geometry"]["status"], "pass")
        self.assertEqual(evidence["appearance"]["status"], "pass")

    def test_blank_reference_is_not_a_valid_baseline(self):
        with self.assertRaises(ValueError):
            compare_images(Image.new("RGB", (200, 200), "white"), Image.new("RGB", (200, 200), "white"), False)

    def test_missing_artwork_fails(self):
        evidence = compare_images(Image.new("RGB", (200, 200), "white"), specimen(), False)
        self.assertEqual(evidence["geometry"]["status"], "fail")

    def test_filled_counter_fails_geometry(self):
        actual = specimen()
        ImageDraw.Draw(actual).ellipse((70, 65, 130, 135), fill=(30, 65, 110))
        self.assertEqual(compare_images(actual, specimen(), False)["geometry"]["status"], "fail")

    def test_wrong_colour_with_same_shape_fails_rgb_appearance(self):
        actual = specimen()
        actual = actual.point(lambda value: value if value == 255 else min(254, value + 100))
        evidence = compare_images(actual, specimen(), False)
        self.assertEqual(evidence["geometry"]["status"], "pass")
        self.assertEqual(evidence["appearance"]["status"], "fail")

    def test_cmyk_colour_accuracy_is_never_certified(self):
        evidence = compare_images(specimen(), specimen(), True)
        self.assertEqual(evidence["geometry"]["status"], "pass")
        self.assertEqual(evidence["appearance"]["status"], "unverified")

    def test_mismatched_dimensions_are_not_resized_silently(self):
        with self.assertRaises(ValueError):
            compare_images(specimen().resize((100, 100)), specimen(), False)

    @unittest.skipUnless(shutil.which("pdftoppm"), "Poppler unavailable: real counter-mutation control is unverified")
    def test_small_counter_damage_fails_the_cmyk_geometry_gate(self):
        # A tiny patch fits under the whole-image tolerance. A real PDF and
        # independent rasterizer must still fail its white-hole semantic probe.
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            references = directory / "references"
            references.mkdir()
            reference = Image.new("RGB", (200, 200), "white")
            draw = ImageDraw.Draw(reference)
            draw.rectangle((30, 30, 170, 170), fill=(30, 65, 110))
            draw.rectangle((70, 70, 130, 130), fill="white")
            reference.save(references / "counter.png")
            writer = PdfWriter()
            page = writer.add_blank_page(width=210 * 72 / 25.4, height=297 * 72 / 25.4)
            scale = 160 * 72 / 25.4 / 200
            stream = DecodedStreamObject()
            stream.set_data((f"q {scale} 0 0 {-scale} {25 * 72 / 25.4} {(297 - 52.5) * 72 / 25.4} cm\n"
                             "0.117647 0.254902 0.431373 rg 30 30 140 140 re 70 70 60 60 re f*\n"
                             "97 97 6 6 re f Q\n").encode())
            page[NameObject("/Contents")] = writer._add_object(stream)
            pdf = directory / "counter-mutant.pdf"
            with pdf.open("wb") as handle:
                writer.write(handle)
            manifest = {"page_count": 1, "cases": [{"id": "counter", "page": 1,
                "art_box_mm": [25, 52.5, 160, 160], "svg_view_box": [0, 0, 200, 200],
                "visual_probes": [
                    {"id": "paint", "x": 40, "y": 40, "rgb": [30, 65, 110], "tolerance": 20},
                    {"id": "hole", "x": 100, "y": 100, "rgb": [255, 255, 255], "tolerance": 20},
                ]}]}
            result = inspect_visual(pdf, manifest, references, directory / "pages", True)
            case = result["cases"][0]
            self.assertEqual(case["geometry"]["status"], "pass")
            self.assertEqual(case["probes"][1]["status"], "fail")
            self.assertEqual(result["geometry_status"], "fail")
            self.assertEqual(result["status"], "fail")


if __name__ == "__main__":
    unittest.main()
