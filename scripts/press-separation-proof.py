#!/usr/bin/env python3
"""Operator-only, single-page press proof pilot. Never run as root."""
import argparse
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import resource
import subprocess
import tempfile

import pikepdf
from PIL import Image, ImageChops, ImageCms, ImageOps

DPI = 96
MAX_PIXELS = 4_000_000
MAX_PDF = 64 * 1024 * 1024
MAX_ICC = 8 * 1024 * 1024
MAX_EXPORTED_SPOTS = 8
MAX_ARTIFACT_BYTES = 16 * 1024 * 1024
MAX_BUNDLE_BYTES = 24 * 1024 * 1024
PLATES = ("Cyan", "Magenta", "Yellow", "Black")
GS = "/usr/bin/gs"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_bounded(path, limit):
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if not data or len(data) > limit:
        raise ValueError("Invalid input size")
    return data


def embedded_profile_and_size(pdf_path, page_number):
    with pikepdf.Pdf.open(pdf_path, attempt_recovery=False) as pdf:
        if not 1 <= page_number <= len(pdf.pages):
            raise ValueError("Invalid page")
        intents = pdf.Root.get("/OutputIntents", [])
        if len(intents) != 1 or str(intents[0].get("/S")) != "/GTS_PDFX":
            raise ValueError("Expected one PDF/X output intent")
        stream = intents[0].get("/DestOutputProfile")
        if stream is None or int(stream.get("/N", 0)) != 4:
            raise ValueError("Expected CMYK output intent")
        icc = stream.read_bytes()
        if not 128 <= len(icc) <= MAX_ICC or icc[12:20] != b"prtrCMYK" or icc[36:40] != b"acsp":
            raise ValueError("Invalid CMYK printer profile")
        page = pdf.pages[page_number - 1]
        if float(page.obj.get("/UserUnit", 1)) != 1:
            raise ValueError("Nonstandard page unit is not supported")
        box = list(map(float, page.mediabox))
        width, height = box[2] - box[0], box[3] - box[1]
        if not all(math.isfinite(v) and 0 < v <= 3000 for v in (width, height)):
            raise ValueError("Unsupported page geometry")
        pixels = math.ceil(width * DPI / 72 + 1) * math.ceil(height * DPI / 72 + 1)
        if pixels > MAX_PIXELS:
            raise ValueError("Page exceeds proof pixel budget")
        return icc


def child_limits():
    resource.setrlimit(resource.RLIMIT_CPU, (35, 40))
    resource.setrlimit(resource.RLIMIT_AS, (1536 * 1024 * 1024,) * 2)
    resource.setrlimit(resource.RLIMIT_FSIZE, (64 * 1024 * 1024,) * 2)


def render_separations(directory, page):
    env = {"PATH": "/usr/bin:/bin", "HOME": str(directory), "LANG": "C", "TMPDIR": str(directory)}
    version = subprocess.run([GS, "--version"], env=env, check=True, capture_output=True,
                             text=True, timeout=5).stdout.strip()
    if not re.fullmatch(r"10\.\d+\.\d+", version):
        raise ValueError("Expected Ghostscript 10")
    args = [GS, "-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-dPDFSTOPONERROR",
            f"-dFirstPage={page}", f"-dLastPage={page}", "-sDEVICE=tiffsep",
            f"-r{DPI}", "-dMaxSpots=32", "-sDefaultCMYKProfile=output.icc",
            "-sOutputICCProfile=output.icc", "-sOutputFile=page.tif",
            "--permit-file-read=output.icc", "input.pdf"]
    # Do not log arbitrary document-supplied names, paths or interpreter output.
    with (directory / "render.log").open("wb") as log:
        proc = subprocess.run(args, cwd=directory, env=env, stdout=log,
                              stderr=log, timeout=60, preexec_fn=child_limits)
    if proc.returncode or (directory / "render.log").stat().st_size:
        raise ValueError("Separation renderer failed or issued diagnostics")
    return version


def load_plate(path, expected=None):
    if not path.is_file() or path.is_symlink() or path.stat().st_size > 64 * 1024 * 1024:
        raise ValueError("Missing or invalid separation")
    with Image.open(path) as image:
        if image.format != "TIFF" or image.mode != "L" or image.n_frames != 1:
            raise ValueError("Expected an eight-bit grayscale separation")
        if image.width * image.height > MAX_PIXELS or (expected and image.size != expected):
            raise ValueError("Separation geometry mismatch")
        return image.copy()


def spot_outputs(extras):
    """Only unambiguous ASCII renderer labels; never use labels as exported paths.
    Unsupported labels fail closed rather than inventing a plate identity."""
    if len(extras) > MAX_EXPORTED_SPOTS:
        raise ValueError("Too many spot plates for the preview budget")
    labels = set()
    result = []
    for index, filename in enumerate(sorted(extras), 1):
        match = re.fullmatch(r"page\(([A-Za-z0-9][A-Za-z0-9 _.-]{0,79})\)\.tif", filename)
        if not match:
            raise ValueError("Unsupported separation label")
        label = match.group(1)
        if label != label.strip() or label.casefold() in labels or label.casefold() in {
            "cyan", "magenta", "yellow", "black", "all", "none"
        }:
            raise ValueError("Ambiguous separation label")
        labels.add(label.casefold())
        result.append((filename, {"name": label, "artifact": f"spot-{index:02d}.png"}))
    return result


def process_coverage(planes, threshold):
    """TIFF gray uses zero for solid ink. Sum process channels only."""
    size = planes[0].size
    if len(planes) != 4 or any(p.mode != "L" or p.size != size for p in planes):
        raise ValueError("Incompatible process planes")
    data = [ImageOps.invert(plane).tobytes() for plane in planes]
    heat, mask = bytearray(len(data[0])), bytearray(len(data[0]))
    maximum = above = 0
    for index, values in enumerate(zip(*data)):
        total = sum(values)
        maximum = max(maximum, total)
        heat[index] = (total + 2) // 4
        if total * 100 > threshold * 255:
            mask[index] = 255
            above += 1
    return (Image.frombytes("L", size, bytes(heat)), Image.frombytes("L", size, bytes(mask)),
            maximum * 100 / 255, above)


def run_proof(source, output, page, pdf_hash, icc_hash, spot_count, threshold):
    if output.exists() or output.is_symlink():
        raise ValueError("Output directory must not exist")
    if not 0 <= threshold <= 400 or not 0 <= spot_count <= 64:
        raise ValueError("Invalid coverage threshold or spot count")
    data = read_bounded(source, MAX_PDF)
    if not data.startswith(b"%PDF-") or sha(data) != pdf_hash:
        raise ValueError("Reviewed PDF digest mismatch")
    with tempfile.TemporaryDirectory(prefix="omi-proof-") as temp:
        directory = Path(temp)
        pdf_path = directory / "input.pdf"
        pdf_path.write_bytes(data)
        icc = embedded_profile_and_size(pdf_path, page)
        if sha(icc) != icc_hash:
            raise ValueError("Reviewed ICC digest mismatch")
        (directory / "output.icc").write_bytes(icc)
        version = render_separations(directory, page)
        expected = {"page.tif", *(f"page({plate}).tif" for plate in PLATES)}
        found = {p.name for p in directory.glob("*.tif")}
        extras = found - expected
        if not expected <= found:
            raise ValueError("Process separations incomplete")
        planes = []
        for plate in PLATES:
            planes.append(load_plate(directory / f"page({plate}).tif", planes[0].size if planes else None))
        spots = spot_outputs(extras)
        heat, mask, maximum, above = process_coverage(planes, threshold)
        # Work in private staging; publish only a complete output directory.
        with tempfile.TemporaryDirectory(prefix=".omi-proof-", dir=output.parent) as stage:
            result = Path(stage) / "result"
            result.mkdir(mode=0o700)
            for name, plane in zip(PLATES, planes):
                plane.save(result / (name.lower() + ".png"))
            for filename, spot in spots:
                load_plate(directory / filename, planes[0].size).save(result / spot["artifact"])
            heat.save(result / "process-tac.png")
            mask.save(result / "process-over-limit.png")
            # Spot equivalents and overprints are not a calibrated composite.
            # Do not produce a color proof if the reviewed report or rasterizer
            # indicates spot inks. The four process plates remain diagnostic.
            rgb_status = "not-run-spot-inks" if spot_count or extras else "rendered"
            if rgb_status == "rendered":
                cmyk = Image.merge("CMYK", tuple(ImageOps.invert(plane) for plane in planes))
                profile = ImageCms.getOpenProfile(io.BytesIO(icc))
                srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB"))
                for name, intent in (("relative", ImageCms.Intent.RELATIVE_COLORIMETRIC),
                                     ("absolute", ImageCms.Intent.ABSOLUTE_COLORIMETRIC)):
                    rgb = ImageCms.profileToProfile(cmyk, profile, srgb,
                                                    renderingIntent=intent, outputMode="RGB")
                    rgb.save(result / f"icc-{name}.png", icc_profile=srgb.tobytes())
            report = {"protocol": "omi-press-proof-pilot/2", "scope": "advisory-rendered-process-plates",
                      "pdfSha256": pdf_hash, "iccSha256": icc_hash, "page": page,
                      "dpi": DPI, "width": heat.width, "height": heat.height,
                      "ghostscript": version, "pillowLittleCms": str(ImageCms.core.littlecms_version),
                      "reportedDocumentSpotCount": spot_count, "additionalSeparationCount": len(extras),
                      "spotPlates": [spot for _, spot in spots],
                      "rgbProof": rgb_status, "processTacMaximumPercent": maximum,
                      "processTacThresholdPercent": threshold, "pixelsAboveThreshold": above,
                      "pixelCount": heat.width * heat.height,
                      "limitations": ["96 DPI sampled MediaBox, including printer marks",
                                      "Process TAC excludes spot plates; no production RIP guarantee",
                                      "Relative/absolute ICC to sRGB are not contract proofs",
                                      "No monitor calibration, trapping or PDF/X validation"]}
            artifacts = sorted(result.iterdir())
            sizes = [p.stat().st_size for p in artifacts]
            if any(size > MAX_ARTIFACT_BYTES for size in sizes) or sum(sizes) > MAX_BUNDLE_BYTES - 65536:
                raise ValueError("Proof bundle exceeds preview budget")
            report["artifacts"] = {p.name: sha(read_bounded(p, MAX_ARTIFACT_BYTES)) for p in artifacts}
            (result / "proof-report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
            result.rename(output)
    return report


def create_overprint_disabled_copy(source, destination):
    """Override explicit PDF ExtGState declarations in a disposable copy.
    Not a general PDF graphics-state interpreter. Never edit the original."""
    visited = 0
    changed = 0
    with pikepdf.Pdf.open(source, attempt_recovery=False) as pdf:
        # Visit indirect objects once; inspect their nested direct values.
        # Avoid recursively following indirect cycles and bound direct traversal.
        def visit(obj, depth=0):
            nonlocal visited, changed
            visited += 1
            if visited > 250_000 or depth > 64:
                raise ValueError("PDF object traversal budget exceeded")
            if isinstance(obj, (pikepdf.Dictionary, pikepdf.Stream)):
                if str(obj.get("/Subtype", "")) == "/PS":
                    raise ValueError("PostScript XObject unsupported")
                if "/ExtGState" in obj:
                    states = obj["/ExtGState"]
                    if not isinstance(states, pikepdf.Dictionary):
                        raise ValueError("Invalid ExtGState resources")
                    for _, state in states.items():
                        if not isinstance(state, pikepdf.Dictionary):
                            raise ValueError("Invalid graphics state")
                        if any(key in state for key in ("/OP", "/op", "/OPM")):
                            for key in ("/OP", "/op"):
                                if key in state and not isinstance(state[key], bool):
                                    raise ValueError("Invalid overprint flag")
                            if "/OPM" in state and (type(state["/OPM"]) is not int or state["/OPM"] not in (0, 1)):
                                raise ValueError("Invalid overprint mode")
                            if state.get("/OP", False) or state.get("/op", False) or state.get("/OPM", 0):
                                state["/OP"] = False
                                state["/op"] = False
                                state["/OPM"] = 0
                                changed += 1
                values = [value for _, value in obj.items()]
            elif isinstance(obj, pikepdf.Array):
                values = list(obj)
            else:
                return
            for value in values:
                if isinstance(value, (pikepdf.Dictionary, pikepdf.Stream, pikepdf.Array)) and not value.is_indirect:
                    visit(value, depth + 1)

        for obj in pdf.objects:
            visit(obj)
        pdf.save(destination)
    return changed


def compare_process_planes(original, disabled, result):
    """Per-sample absolute difference of matching process separations.
    Black = no change; white = largest possible single-channel change."""
    combined = None
    stats = {}
    for plate in PLATES:
        name = plate.lower()
        with Image.open(original / (name + ".png")) as before, Image.open(disabled / (name + ".png")) as after:
            if before.mode != "L" or after.mode != "L" or before.size != after.size or before.width * before.height > MAX_PIXELS:
                raise ValueError("Incompatible comparison planes")
            delta = ImageChops.difference(before, after)
            histogram = delta.histogram()
            stats[name] = {"changedPixels": sum(histogram[1:]), "maxAbsoluteSampleDelta": delta.getextrema()[1]}
            combined = delta.copy() if combined is None else ImageChops.lighter(combined, delta)
    combined.save(result / "overprint-difference.png")
    combined.point([0] + [255] * 255).save(result / "overprint-changed-mask.png")
    return stats, sum(combined.histogram()[1:])


def run_overprint_comparison(source, output, page, pdf_hash, icc_hash, spot_count, threshold):
    """Offline process-only comparison; never invoked by the worker route.
    Two render passes, original bytes retained, separate diagnostic result."""
    if output.exists() or output.is_symlink() or spot_count != 0:
        raise ValueError("Comparison requires a new output directory and process-only proof")
    data = read_bounded(source, MAX_PDF)
    if sha(data) != pdf_hash:
        raise ValueError("Reviewed PDF digest mismatch")
    with tempfile.TemporaryDirectory(prefix=".omi-overprint-", dir=output.parent) as temp:
        directory = Path(temp)
        original_pdf = directory / "original.pdf"
        disabled_pdf = directory / "disabled.pdf"
        original_pdf.write_bytes(data)
        changed = create_overprint_disabled_copy(original_pdf, disabled_pdf)
        disabled_hash = sha(read_bounded(disabled_pdf, MAX_PDF))
        original = directory / "original"
        disabled = directory / "disabled"
        before = run_proof(original_pdf, original, page, pdf_hash, icc_hash, 0, threshold)
        after = run_proof(disabled_pdf, disabled, page, disabled_hash, icc_hash, 0, threshold)
        if before["rgbProof"] != "rendered" or after["rgbProof"] != "rendered":
            raise ValueError("Spot plates not supported in this comparison")
        if (before["width"], before["height"]) != (after["width"], after["height"]):
            raise ValueError("Comparison raster geometry mismatch")
        if before["ghostscript"] != after["ghostscript"] or before["pillowLittleCms"] != after["pillowLittleCms"]:
            raise ValueError("Comparison renderer version mismatch")
        result = directory / "result"
        result.mkdir(mode=0o700)
        for label, proof_dir in (("original", original), ("disabled", disabled)):
            for plate in PLATES:
                name = plate.lower() + ".png"
                (result / (label + "-" + name)).write_bytes(read_bounded(proof_dir / name, MAX_ARTIFACT_BYTES))
            (result / (label + "-icc.png")).write_bytes(read_bounded(proof_dir / "icc-relative.png", MAX_ARTIFACT_BYTES))
        stats, changed_pixels = compare_process_planes(original, disabled, result)
        if sha(read_bounded(original_pdf, MAX_PDF)) != pdf_hash or sha(read_bounded(source, MAX_PDF)) != pdf_hash:
            raise ValueError("Original PDF changed during comparison")
        artifacts = sorted(result.iterdir())
        if sum(p.stat().st_size for p in artifacts) > MAX_BUNDLE_BYTES - 65536:
            raise ValueError("Comparison exceeds bundle budget")
        report = {"protocol": "omi-overprint-comparison/1", "scope": "explicit-extgstate-override-process-only",
                  "pdfSha256": pdf_hash, "alternatePdfSha256": disabled_hash, "iccSha256": icc_hash,
                  "page": page, "dpi": DPI, "width": before["width"], "height": before["height"],
                  "pixelCount": before["pixelCount"], "modifiedGraphicsStates": changed,
                  "changedPixels": changed_pixels, "channels": stats,
                  "ghostscript": before["ghostscript"], "pillowLittleCms": before["pillowLittleCms"],
                  "artifacts": {p.name: sha(read_bounded(p, MAX_ARTIFACT_BYTES)) for p in artifacts},
                  "limitations": ["Original vs disposable copy with explicit ExtGState overrides",
                                  "Process-only, 96 DPI, MediaBox including marks",
                                  "Not a complete graphics-state interpreter, object attribution or production RIP"]}
        (result / "comparison-report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        result.rename(output)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--page", type=int, required=True)
    parser.add_argument("--pdf-sha256", required=True)
    parser.add_argument("--icc-sha256", required=True)
    parser.add_argument("--spot-count", type=int, required=True, help="Document spot count from reviewed report")
    parser.add_argument("--tac-limit", type=float, required=True)
    parser.add_argument("--compare-overprint", action="store_true", help="Offline two-pass process-only ExtGState comparison")
    args = parser.parse_args()
    if os.geteuid() == 0:
        parser.error("Use a dedicated unprivileged sandbox account, never root")
    if not all(re.fullmatch(r"[a-f0-9]{64}", v) for v in (args.pdf_sha256, args.icc_sha256)):
        parser.error("Expected lowercase SHA-256 digests")
    try:
        operation = run_overprint_comparison if args.compare_overprint else run_proof
        operation(args.pdf, args.output, args.page, args.pdf_sha256, args.icc_sha256, args.spot_count, args.tac_limit)
    except Exception:
        parser.exit(1, "Proof pilot failed; no approved proof output. Check the operator inputs and isolated renderer.\n")
    print("Advisory comparison completed; inspect comparison-report.json." if args.compare_overprint else
          "Advisory proof pilot completed; inspect proof-report.json.")


if __name__ == "__main__":
    main()
