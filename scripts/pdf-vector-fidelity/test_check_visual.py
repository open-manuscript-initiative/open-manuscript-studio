#!/usr/bin/env python3
"""Controls for the pixel oracle, including deliberately damaged artwork."""
import unittest
import shutil
import tempfile
from pathlib import Path

import struct

import numpy as np
import png
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject

from check_visual import compare_images, inspect_visual
from raster import read_png, write_png, resize_lanczos, dilate_two, probe_median


def blank():
    return np.full((200, 200, 3), 255, dtype=np.uint8)


def ellipse_mask():
    y, x = np.ogrid[:200, :200]
    return ((x - 100) / 30) ** 2 + ((y - 100) / 35) ** 2 <= 1


def specimen():
    image = blank()
    image[30:171, 30:171] = (30, 65, 110)
    image[ellipse_mask()] = 255
    return image


class VisualOracleTests(unittest.TestCase):
    def test_identical_artwork_passes(self):
        evidence = compare_images(specimen(), specimen(), False)
        self.assertEqual(evidence["geometry"]["status"], "pass")
        self.assertEqual(evidence["appearance"]["status"], "pass")

    def test_blank_reference_is_not_a_valid_baseline(self):
        with self.assertRaises(ValueError):
            compare_images(blank(), blank(), False)

    def test_missing_artwork_fails(self):
        evidence = compare_images(blank(), specimen(), False)
        self.assertEqual(evidence["geometry"]["status"], "fail")

    def test_filled_counter_fails_geometry(self):
        actual = specimen()
        actual[ellipse_mask()] = (30, 65, 110)
        self.assertEqual(compare_images(actual, specimen(), False)["geometry"]["status"], "fail")

    def test_wrong_colour_with_same_shape_fails_rgb_appearance(self):
        actual = specimen()
        actual = np.where(actual == 255, 255, np.minimum(254, actual.astype(np.int16) + 100)).astype(np.uint8)
        evidence = compare_images(actual, specimen(), False)
        self.assertEqual(evidence["geometry"]["status"], "pass")
        self.assertEqual(evidence["appearance"]["status"], "fail")

    def test_cmyk_colour_accuracy_is_never_certified(self):
        evidence = compare_images(specimen(), specimen(), True)
        self.assertEqual(evidence["geometry"]["status"], "pass")
        self.assertEqual(evidence["appearance"]["status"], "unverified")

    def test_mismatched_dimensions_are_not_resized_silently(self):
        with self.assertRaises(ValueError):
            compare_images(specimen()[:100, :100], specimen(), False)

    def test_png_only_roundtrip_rejects_non_png_and_integer_rasters(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "fixture.png"
            write_png(path, specimen())
            np.testing.assert_array_equal(read_png(path), specimen())
            path.write_bytes(b"II*\x00" + bytes(33))
            with self.assertRaisesRegex(ValueError, "PNG"):
                read_png(path)
            with path.open("wb") as handle:
                png.Writer(1, 1, bitdepth=16, greyscale=True).write(handle, [[65535]])
            with self.assertRaisesRegex(ValueError, "8-bit"):
                read_png(path)
            # Reject an oversized header before a decoder can allocate pixels.
            path.write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" +
                             struct.pack(">IIBBBBB", 8000, 8000, 8, 2, 0, 0, 0) + bytes(4))
            with self.assertRaisesRegex(ValueError, "limit"):
                read_png(path)
            with self.assertRaises(ValueError):
                compare_images(specimen().astype(np.int32), specimen(), False)

    def test_rgba_png_preserves_rgb_channels(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "rgba.png"
            with path.open("wb") as handle:
                png.Writer(2, 1, greyscale=False, alpha=True).write(handle, [[16, 20, 33, 255, 11, 12, 13, 0]])
            np.testing.assert_array_equal(read_png(path), np.array([[[16, 20, 33], [11, 12, 13]]], dtype=np.uint8))

    def test_lanczos_reference_pixels_and_probe_rounding(self):
        # Fixed 8-bit RGB regression vectors lock the radius-three resampling
        # and upper-median semantics independently of any external image library.
        strip = np.array([[[0, 0, 0], [255, 255, 255], [0, 0, 0]]], dtype=np.uint8)
        resized = resize_lanczos(strip, 7, 1)
        self.assertEqual(resized.shape, (1, 7, 3))
        np.testing.assert_array_equal(resized[0, :, 0], [0, 34, 167, 255, 167, 34, 0])
        strip = np.repeat(np.array([0, 255, 0, 255, 0, 255, 0, 255, 0], dtype=np.uint8)[None, :, None], 3, axis=2)
        np.testing.assert_array_equal(resize_lanczos(strip, 3, 1)[0, :, 0], [113, 134, 113])
        np.testing.assert_array_equal(resize_lanczos(specimen(), 200, 200), specimen())
        solid = np.full((90, 110, 3), (30, 65, 110), np.uint8)
        np.testing.assert_array_equal(resize_lanczos(solid, 60, 71), np.full((71, 60, 3), (30, 65, 110), np.uint8))
        even_patch = np.array([[[0, 40, 100], [100, 80, 200]]], dtype=np.uint8)
        self.assertEqual(probe_median(even_patch, 0, 0), [100, 80, 200])
        mask = np.zeros((9, 9), dtype=bool)
        mask[4, 4] = True
        expanded = dilate_two(mask)
        self.assertEqual(int(expanded.sum()), 25)
        self.assertTrue(expanded[2, 2])
        self.assertFalse(expanded[1, 4])

    @unittest.skipUnless(shutil.which("pdftoppm"), "Poppler unavailable: real counter-mutation control is unverified")
    def test_small_counter_damage_fails_the_cmyk_geometry_gate(self):
        # A tiny patch fits under the whole-image tolerance. A real PDF and
        # independent rasterizer must still fail its white-hole semantic probe.
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            references = directory / "references"
            references.mkdir()
            reference = blank()
            reference[30:171, 30:171] = (30, 65, 110)
            reference[70:131, 70:131] = 255
            write_png(references / "counter.png", reference)
            def make_pdf(name, damage):
                writer = PdfWriter()
                page = writer.add_blank_page(width=210 * 72 / 25.4, height=297 * 72 / 25.4)
                scale = 160 * 72 / 25.4 / 200
                stream = DecodedStreamObject()
                stream.set_data((f"q {scale} 0 0 {-scale} {25 * 72 / 25.4} {(297 - 52.5) * 72 / 25.4} cm\n"
                                 "0.117647 0.254902 0.431373 rg 30 30 140 140 re 70 70 60 60 re f*\n"
                                 + ("97 97 6 6 re f " if damage else "") + "Q\n").encode())
                page[NameObject("/Contents")] = writer._add_object(stream)
                pdf = directory / name
                with pdf.open("wb") as handle:
                    writer.write(handle)
                return pdf

            pdf = make_pdf("counter-mutant.pdf", True)
            manifest = {"page_count": 1, "cases": [{"id": "counter", "page": 1,
                "art_box_mm": [25, 52.5, 160, 160], "svg_view_box": [0, 0, 200, 200],
                "visual_probes": [
                    {"id": "paint", "x": 40, "y": 40, "rgb": [30, 65, 110], "tolerance": 20},
                    {"id": "hole", "x": 100, "y": 100, "rgb": [255, 255, 255], "tolerance": 20},
                ]}]}
            clean = make_pdf("counter-correct.pdf", False)
            for dpi in (144, 300):
                positive = inspect_visual(clean, manifest, references, directory / "positive", True, dpi=dpi)
                self.assertEqual(positive["geometry_status"], "pass", positive)
                self.assertEqual(positive["cases"][0]["probes"][1]["status"], "pass")
            result = inspect_visual(pdf, manifest, references, directory / "pages", True)
            case = result["cases"][0]
            self.assertEqual(case["geometry"]["status"], "pass")
            self.assertEqual(case["probes"][1]["status"], "fail")
            self.assertEqual(result["geometry_status"], "fail")
            self.assertEqual(result["status"], "fail")


if __name__ == "__main__":
    unittest.main()
