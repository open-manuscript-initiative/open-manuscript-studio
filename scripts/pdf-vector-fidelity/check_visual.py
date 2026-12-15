#!/usr/bin/env python3
"""Independent Poppler rendering of the isolated SVG fixture pages.

Object evidence is checked separately by inspect_pdf.py. This program compares
the PDF rasterization with Chromium's original SVG display, never with a PNG
extracted from the PDF itself. CMYK output is checked for geometry only: the
test is deliberately not a contract proof or an ICC colour accuracy claim.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys

from PIL import Image, ImageChops, ImageFilter, ImageStat
from pypdf import PdfReader


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def foreground(image: Image.Image) -> Image.Image:
    red, green, blue = image.convert("RGB").split()
    darkest = ImageChops.darker(ImageChops.darker(red, green), blue)
    return darkest.point(lambda value: 255 if value < 235 else 0)


def compare_images(actual: Image.Image, expected: Image.Image, colour_managed: bool) -> dict:
    actual, expected = actual.convert("RGB"), expected.convert("RGB")
    if actual.size != expected.size:
        raise ValueError("Reference and PDF crop dimensions do not agree")
    left, right = foreground(actual), foreground(expected)
    reference_pixels = sum(right.histogram()[1:])
    if reference_pixels < 100:
        raise ValueError("The original SVG reference is blank or has insufficient painted area")
    # A two-pixel allowance tolerates independent antialiasing. Small counters
    # and edited nodes must also have explicit semantic probes in the manifest.
    extra = ImageChops.subtract(left, right.filter(ImageFilter.MaxFilter(5)))
    missing = ImageChops.subtract(right, left.filter(ImageFilter.MaxFilter(5)))
    denominator = max(1, sum(left.histogram()[1:]), sum(right.histogram()[1:]))
    mismatch = (sum(extra.histogram()[1:]) + sum(missing.histogram()[1:])) / denominator
    difference = ImageChops.difference(actual, expected)
    mae = sum(ImageStat.Stat(difference).mean) / 3
    channels = difference.split()
    worst = ImageChops.lighter(ImageChops.lighter(channels[0], channels[1]), channels[2])
    large = sum(worst.histogram()[33:]) / (actual.width * actual.height)
    return {
        "reference_foreground_pixels": reference_pixels,
        "geometry": {
            "status": "pass" if mismatch <= 0.02 else "fail",
            "unmatched_foreground_fraction": round(mismatch, 6),
            "maximum": 0.02,
            "boundary_allowance_px": 2,
        },
        "appearance": {
            "status": "unverified" if colour_managed else ("pass" if mae <= 8 and large <= 0.035 else "fail"),
            "mean_absolute_rgb_error": round(mae, 4),
            "large_error_fraction": round(large, 6),
            "maximum_mean_error": 8,
            "maximum_large_error_fraction": 0.035,
            "reason": "CMYK separation changes RGB appearance; no calibrated ICC contract proof was performed."
                if colour_managed else "Independent Poppler PDF render compared with original SVG browser pixels.",
        },
    }


def inspect_visual(pdf: Path, manifest: dict, references: Path, directory: Path, colour_managed: bool,
                   *, dpi: int = 144) -> dict:
    directory.mkdir(parents=True, exist_ok=True)
    for stale in directory.glob("page-*.png"):
        stale.unlink()
    result = {"protocol": "omi-pdf-vector-visual/1", "status": "unverified", "cases": [],
              "pdf_sha256": sha256(pdf), "dpi": dpi, "colour_managed": colour_managed}
    reader = PdfReader(pdf, strict=True)
    if manifest.get("page_count") != len(reader.pages):
        result.update(status="fail", geometry_status="fail", reason="PDF page count does not equal the reference manuscript page count")
        return result
    rendering = subprocess.run(["pdftoppm", "-r", str(dpi), "-png", str(pdf), str(directory / "page")],
                               capture_output=True, timeout=120, check=False)
    if rendering.returncode:
        result["reason"] = "Poppler could not render the PDF: " + rendering.stderr.decode(errors="replace")[:2000]
        return result
    result["renderer"] = subprocess.run(["pdftoppm", "-v"], capture_output=True, timeout=10).stderr.decode().splitlines()[0]
    page_images = sorted(directory.glob("page-*.png"), key=lambda path: int(path.stem.split("-")[-1]))
    if len(page_images) != len(reader.pages):
        result["reason"] = "Poppler page count does not agree with the PDF parser"
        return result
    for case in manifest["cases"]:
        record = {"id": case["id"], "page": case["page"], "status": "unverified", "reference_status": "unverified"}
        result["cases"].append(record)
        try:
            index = case["page"] - 1
            if not 0 <= index < len(reader.pages):
                record.update(status="fail", geometry_status="fail", reason="Expected fixture page is missing")
                continue
            reference = references / (case["id"] + ".png")
            if not reference.is_file():
                record["reason"] = "Original SVG screenshot is unavailable"
                continue
            page = reader.pages[index]
            media, trim = page.mediabox, page.trimbox
            art = case.get("art_box_mm", manifest.get("art_box_mm"))
            if not art or len(art) != 4:
                record["reason"] = "The fixture does not declare its exact artwork position"
                continue
            x, y, width, height = art
            pixels = Image.open(page_images[index]).convert("RGB")
            # Use observed render dimensions (Poppler rounds page sizes), while
            # respecting TrimBox offsets when the press worker adds bleed.
            sx, sy = pixels.width / float(media.width), pixels.height / float(media.height)
            left = (float(trim.left - media.left) + x * 72 / 25.4) * sx
            top = (float(media.top - trim.top) + y * 72 / 25.4) * sy
            box = (round(left), round(top), round(left + width * 72 / 25.4 * sx), round(top + height * 72 / 25.4 * sy))
            if box[0] < 0 or box[1] < 0 or box[2] > pixels.width or box[3] > pixels.height:
                record.update(status="fail", geometry_status="fail", reason="Declared artwork extends outside the rendered page")
                continue
            expected = Image.open(reference).convert("RGB")
            if not any(min(probe.get("rgb", [255, 255, 255])) < 235 for probe in case.get("visual_probes", [])):
                record["reason"] = "The case has no non-white semantic probe for its original SVG"
                continue
            actual = pixels.crop(box).resize(expected.size, Image.Resampling.LANCZOS)
            actual_path = directory / (case["id"] + ".png")
            actual.save(actual_path)
            record.update(compare_images(actual, expected, colour_managed))
            record["crop_png"] = str(actual_path)
            record["reference_sha256"] = sha256(reference)
            record["probes"] = []
            viewbox = case.get("svg_view_box", [0, 0, expected.width, expected.height])
            for probe in case.get("visual_probes", []):
                px = round((probe["x"] - viewbox[0]) / viewbox[2] * expected.width)
                py = round((probe["y"] - viewbox[1]) / viewbox[3] * expected.height)
                if not (0 <= px < actual.width and 0 <= py < actual.height):
                    raise ValueError("A semantic probe lies outside the artwork")
                patch = actual.crop((max(0, px - 2), max(0, py - 2), min(actual.width, px + 3), min(actual.height, py + 3)))
                rgb = [round(value) for value in ImageStat.Stat(patch).median]
                tolerance = probe.get("tolerance", 24)
                wanted = probe["rgb"]
                source_patch = expected.crop((max(0, px - 2), max(0, py - 2), min(expected.width, px + 3), min(expected.height, py + 3)))
                source_rgb = [round(value) for value in ImageStat.Stat(source_patch).median]
                if max(abs(a - b) for a, b in zip(source_rgb, wanted)) > tolerance:
                    raise ValueError("The original SVG does not satisfy its declared semantic probe: " + probe["id"])
                # White holes/background remain a meaningful geometric
                # assertion even after legitimate CMYK colour conversion.
                testable = not colour_managed or min(wanted) >= 250
                passed = max(abs(a - b) for a, b in zip(rgb, wanted)) <= tolerance
                record["probes"].append({"id": probe["id"], "status": ("pass" if passed else "fail") if testable else "unverified",
                                         "rgb": rgb, "expected_rgb": wanted, "tolerance": tolerance,
                                         "meaning": probe.get("meaning", "")})
            statuses = [record["geometry"]["status"], record["appearance"]["status"]] + [p["status"] for p in record["probes"]]
            record["reference_status"] = "pass"
            geometry_statuses = [record["geometry"]["status"]] + [p["status"] for p in record["probes"] if p["status"] != "unverified"]
            record["geometry_status"] = "fail" if "fail" in geometry_statuses else "pass"
            record["status"] = "fail" if "fail" in statuses else "unverified" if "unverified" in statuses else "pass"
        except (OSError, ValueError, KeyError, TypeError, IndexError) as error:
            record["reason"] = f"Visual check unavailable: {error}"
    statuses = [record["status"] for record in result["cases"]]
    result["status"] = "fail" if "fail" in statuses else "unverified" if not statuses or "unverified" in statuses else "pass"
    geometry_statuses = [record.get("geometry_status", "unverified") for record in result["cases"]]
    result["geometry_status"] = "fail" if "fail" in geometry_statuses else "unverified" if not geometry_statuses or "unverified" in geometry_statuses else "pass"
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--references", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--colour-managed", action="store_true")
    parser.add_argument("--dpi", type=int, choices=(144, 300), default=144,
                        help="Standalone proof resolution; the standard diagnostic continues to use 144 dpi.")
    args = parser.parse_args()
    try:
        report = inspect_visual(args.pdf, json.loads(args.manifest.read_text()), args.references,
                                args.output.parent / (args.output.stem + "-pages"), args.colour_managed, dpi=args.dpi)
    except Exception as error:
        report = {"protocol": "omi-pdf-vector-visual/1", "status": "unverified", "reason": str(error), "cases": []}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps({"status": report["status"], "output": str(args.output)}, ensure_ascii=False))
    return 1 if report["status"] == "fail" else 0


if __name__ == "__main__":
    sys.exit(main())
