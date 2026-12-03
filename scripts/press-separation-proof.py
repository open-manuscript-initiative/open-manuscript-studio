#!/usr/bin/env python3
"""Operator-only, single-page press proof pilot. Never run as root."""
import argparse
import base64
import ctypes as ct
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
import time
import zlib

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


# Trace instructions rather than guessing object identity from raster overlap.
# A record's path is the sequence of 1-based instruction ordinals from
# the selected page through invoked Form XObjects. No document text,
# resource names, coordinates or arbitrary operands leave the helper.
# Coordinates are a conservative control-point hull, not visible ink bounds.
IDENTITY_MATRIX = (1, 0, 0, 1, 0, 0)


def geometry_numbers(values, size):
    if len(values) != size:
        raise ValueError("Invalid geometry operands")
    nums = tuple(float(value) for value in values)
    if any(not math.isfinite(value) or abs(value) > 1e9 for value in nums):
        raise ValueError("Geometry outside numeric budget")
    return nums


def concat_matrix(outer, inner):
    a, b, c, d, e, f = outer
    g, h, i, j, k, l = inner
    return geometry_numbers((a*g+c*h, b*g+d*h, a*i+c*j, b*i+d*j,
                             a*k+c*l+e, b*k+d*l+f), 6)


def page_hull_geometry(page):
    # Only the unrotated, origin-zero, default-unit MediaBox is qualified
    # for the raster overlay. The structural trace remains available otherwise.
    box = geometry_numbers(page.mediabox, 4)
    node = page.obj
    for _ in range(64):
        if "/Rotate" in node:
            if int(node["/Rotate"]) % 360 != 0:
                return None
            break
        node = node.get("/Parent")
        if node is None:
            break
    else:
        return None
    if box[0] != 0 or box[1] != 0 or box[2] <= 0 or box[3] <= 0 or float(page.obj.get("/UserUnit", 1)) != 1:
        return None
    return box[2], box[3]


def normalized_hull(bounds, geometry):
    if bounds is None or geometry is None:
        return None
    w, h = geometry
    x0, y0, x1, y1 = bounds
    # No off-page clamping: the mark is omitted rather than disguising
    # incomplete/off-page geometry as a qualified on-page location.
    if not (0 <= x0 < x1 <= w and 0 <= y0 < y1 <= h):
        return None
    return [x0/w, 1-y1/h, x1/w, 1-y0/h]


def trace_overprint_paint(source, page_number):
    max_instructions = 100_000
    max_decoded_bytes = 8 * 1024 * 1024
    instructions = decoded_bytes = active = inactive = untracked = applications = 0
    records = []
    ancestors = set()
    fills = {"f", "F", "f*"}
    strokes = {"S", "s"}
    both = {"B", "B*", "b", "b*"}
    text = {"Tj", "TJ", "'", '"'}

    with pikepdf.Pdf.open(source, attempt_recovery=False) as pdf:
        page = pdf.pages[page_number - 1]
        try:
            geometry = page_hull_geometry(page)
        except Exception:
            geometry = None
        node = page.obj
        resources = None
        for _ in range(64):
            if "/Resources" in node:
                resources = node["/Resources"]
                break
            node = node.get("/Parent")
            if node is None:
                break
        if resources is None:
            resources = pikepdf.Dictionary()

        def apply_state(state, ext):
            nonlocal applications
            if not isinstance(ext, pikepdf.Dictionary):
                raise ValueError("Invalid graphics state")
            op, fill, mode, tr = state
            if "/OP" in ext:
                if not isinstance(ext["/OP"], bool):
                    raise ValueError("Invalid OP")
                op = ext["/OP"]
                # OP also supplies nonstroking state when op is absent.
                fill = op
            if "/op" in ext:
                if not isinstance(ext["/op"], bool):
                    raise ValueError("Invalid op")
                fill = ext["/op"]
            if "/OPM" in ext:
                mode = ext["/OPM"]
                if type(mode) is not int or mode not in (0, 1):
                    raise ValueError("Invalid OPM")
            if any(key in ext for key in ("/OP", "/op", "/OPM")):
                applications += 1
            return (op, fill, mode, tr)

        def walk(stream, res, state, prefix, depth, matrix):
            nonlocal instructions, decoded_bytes, active, inactive, untracked
            if depth > 12 or not isinstance(res, pikepdf.Dictionary):
                raise ValueError("Unsupported resources or nesting")
            content = stream.obj.get("/Contents") if isinstance(stream, pikepdf.Page) else stream
            streams = list(content) if isinstance(content, pikepdf.Array) else ([] if content is None else [content])
            for item in streams:
                if not isinstance(item, pikepdf.Stream):
                    raise ValueError("Invalid content stream")
                decoded_bytes += len(item.read_bytes())
                if decoded_bytes > max_decoded_bytes:
                    raise ValueError("Decoded content budget exceeded")
            stack = []
            bounds = None
            geometry_valid = matrix is not None
            path_valid = True
            for index, ins in enumerate(pikepdf.parse_content_stream(stream), 1):
                instructions += 1
                if instructions > max_instructions:
                    raise ValueError("Instruction budget exceeded")
                operator = str(ins.operator)
                operands = ins.operands
                path = prefix + [index]
                if operator == "q":
                    if len(stack) >= 64:
                        raise ValueError("Graphics stack budget exceeded")
                    stack.append((state, matrix, geometry_valid))
                elif operator == "Q":
                    if not stack:
                        raise ValueError("Unbalanced graphics state")
                    state, matrix, geometry_valid = stack.pop()
                elif operator == "cm":
                    if geometry_valid:
                        try:
                            matrix = concat_matrix(matrix, geometry_numbers(operands, 6))
                        except (ValueError, TypeError, OverflowError):
                            geometry_valid = False
                elif operator in ("m", "l", "c", "v", "y", "re"):
                    if geometry_valid and path_valid:
                        try:
                            n = {"m": 2, "l": 2, "c": 6, "v": 4, "y": 4, "re": 4}[operator]
                            values = geometry_numbers(operands, n)
                            if operator == "re":
                                x, y, w, h = values
                                values = (x, y, x+w, y, x+w, y+h, x, y+h)
                            a, b, c, d, e, f = matrix
                            for x, y in zip(values[::2], values[1::2]):
                                px, py = geometry_numbers((a*x+c*y+e, b*x+d*y+f), 2)
                                bounds = (px, py, px, py) if bounds is None else (
                                    min(bounds[0], px), min(bounds[1], py), max(bounds[2], px), max(bounds[3], py))
                        except (ValueError, TypeError, OverflowError):
                            path_valid = False
                    else:
                        path_valid = False
                elif operator == "n":
                    bounds, path_valid = None, True
                elif operator == "gs":
                    if len(operands) != 1:
                        raise ValueError("Invalid gs")
                    ext = res.get("/ExtGState", pikepdf.Dictionary()).get(str(operands[0]))
                    state = apply_state(state, ext)
                elif operator == "Tr":
                    if len(operands) != 1 or type(operands[0]) is not int or not 0 <= operands[0] <= 7:
                        raise ValueError("Invalid text rendering mode")
                    state = (*state[:3], operands[0])
                elif operator == "Do":
                    if len(operands) != 1:
                        raise ValueError("Invalid XObject invocation")
                    child = res.get("/XObject", pikepdf.Dictionary()).get(str(operands[0]))
                    if not isinstance(child, pikepdf.Stream):
                        raise ValueError("Invalid XObject")
                    if str(child.get("/Subtype")) == "/Form":
                        key = child.objgen
                        if key in ancestors:
                            raise ValueError("Recursive form")
                        ancestors.add(key)
                        try:
                            child_matrix = None
                            if geometry_valid:
                                try:
                                    child_matrix = concat_matrix(matrix, geometry_numbers(child.get("/Matrix", IDENTITY_MATRIX), 6))
                                except (ValueError, TypeError, OverflowError):
                                    pass
                            walk(child, child.get("/Resources", res), state, path, depth + 1, child_matrix)
                        finally:
                            ancestors.remove(key)
                    else:
                        untracked += 1
                elif operator in ("sh", "INLINE IMAGE", "BI", "ID", "EI"):
                    untracked += 1
                else:
                    op, fill, mode, tr = state
                    is_fill = operator in fills or operator in both or (operator in text and tr in (0, 2, 4, 6))
                    is_stroke = operator in strokes or operator in both or (operator in text and tr in (1, 2, 5, 6))
                    if not (is_fill or is_stroke):
                        continue
                    if (is_fill and fill) or (is_stroke and op):
                        active += 1
                        if len(records) < 100:
                            record = {"path": path, "kind": "text" if operator in text else "path",
                                      "fill": is_fill, "stroke": is_stroke,
                                      "fillOverprint": fill, "strokeOverprint": op, "mode": mode}
                            if operator in fills and path_valid and geometry_valid:
                                hull = normalized_hull(bounds, geometry)
                                if hull is not None:
                                    record["fillHull"] = hull
                            records.append(record)
                    else:
                        inactive += 1
                    if operator in fills or operator in strokes or operator in both:
                        bounds, path_valid = None, True
            if stack:
                raise ValueError("Unbalanced graphics state")

        walk(page, resources, (False, False, 0, 0), [], 0, IDENTITY_MATRIX if geometry else None)
    return {"status": "scanned", "instructions": instructions, "applications": applications,
            "activePaints": active, "inactivePaints": inactive, "untrackedPaints": untracked,
            "records": records}


def optional_overprint_trace(source, page):
    try:
        return trace_overprint_paint(source, page)
    except Exception:
        # Keep valid raster evidence available. Never leak parser error text
        # and never turn incomplete structural evidence into zero findings.
        return {"status": "unavailable"}


def run_overprint_comparison(source, output, page, pdf_hash, icc_hash, spot_count, threshold):
    """Process-only comparison, also used by the isolated opt-in worker.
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
        trace = optional_overprint_trace(original_pdf, page)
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
                  "changedPixels": changed_pixels, "channels": stats, "paintTrace": trace,
                  "ghostscript": before["ghostscript"], "pillowLittleCms": before["pillowLittleCms"],
                  "artifacts": {p.name: sha(read_bounded(p, MAX_ARTIFACT_BYTES)) for p in artifacts},
                  "limitations": ["Original vs disposable copy with explicit ExtGState overrides",
                                  "Process-only, 96 DPI, MediaBox including marks",
                                  "Not a complete graphics-state interpreter, object attribution or production RIP"]}
        (result / "comparison-report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        result.rename(output)
    return report


def gamut_flags(rgb_values, icc, source_icc=None, *, pixel_map=False):
    """LittleCMS relative colorimetric proofing gamut alarm, two sentinels.
    The second transform eliminates collisions with a real output color."""
    if len(rgb_values) > (262144 if pixel_map else 256) or any(len(rgb) != 3 or any(type(v) is not int or not 0 <= v <= 65535 for v in rgb) for rgb in rgb_values):
        raise ValueError("Invalid source gamut palette")
    if not 128 <= len(icc) <= MAX_ICC or icc[12:20] != b"prtrCMYK" or icc[36:40] != b"acsp":
        raise ValueError("Invalid printer profile")
    if source_icc is not None and (not 128 <= len(source_icc) <= MAX_ICC or source_icc[16:20] != b"RGB " or source_icc[36:40] != b"acsp"):
        raise ValueError("Invalid RGB source profile")
    lib = ct.CDLL("liblcms2.so.2")
    ptr, uint, word = ct.c_void_p, ct.c_uint32, ct.c_uint16
    for name, args, rest in (
        ("cmsCreateContext", [ptr, ptr], ptr),
        ("cmsDeleteContext", [ptr], None),
        ("cmsCreate_sRGBProfileTHR", [ptr], ptr),
        ("cmsOpenProfileFromMemTHR", [ptr, ptr, uint], ptr),
        ("cmsCloseProfile", [ptr], ct.c_int),
        ("cmsSetAlarmCodesTHR", [ptr, ct.POINTER(word)], None),
        ("cmsCreateProofingTransformTHR", [ptr, ptr, uint, ptr, uint, ptr, uint, uint, uint], ptr),
        ("cmsDoTransform", [ptr, ptr, ptr, uint], None),
        ("cmsDeleteTransform", [ptr], None),
        ("cmsGetEncodedCMMversion", [], ct.c_int),
    ):
        fn = getattr(lib, name)
        fn.argtypes, fn.restype = args, rest
    context = lib.cmsCreateContext(None, None)
    if not context:
        raise ValueError("LittleCMS context failed")
    srgb = printer = source_profile = None
    try:
        # Keep the ICC buffer alive until both transforms and profiles close.
        icc_buffer = ct.create_string_buffer(icc)
        srgb = lib.cmsCreate_sRGBProfileTHR(context)
        printer = lib.cmsOpenProfileFromMemTHR(context, icc_buffer, len(icc))
        source_buffer = ct.create_string_buffer(source_icc) if source_icc is not None else None
        source_profile = lib.cmsOpenProfileFromMemTHR(context, source_buffer, len(source_icc)) if source_icc is not None else srgb
        if not srgb or not printer or not source_profile:
            raise ValueError("LittleCMS profile failed")
        if not rgb_values:
            return [], lib.cmsGetEncodedCMMversion()
        # TYPE_RGB_16 = COLORSPACE_SH(PT_RGB) | CHANNELS_SH(3) | BYTES_SH(2)
        rgb16 = (4 << 16) | (3 << 3) | 2
        n = len(rgb_values)
        source = (word * (3*n))(*(v for rgb in rgb_values for v in rgb))
        results = []
        for alarm in (12345, 54321):
            codes = (word * 16)(*([alarm] * 16))
            lib.cmsSetAlarmCodesTHR(context, codes)
            transform = lib.cmsCreateProofingTransformTHR(
                context, source_profile, rgb16, srgb, rgb16, printer,
                1, 1, 0x1000 | 0x4000)  # relative intent; GAMUTCHECK | SOFTPROOFING
            if not transform:
                raise ValueError("LittleCMS gamut transform failed")
            try:
                output = (word * (3*n))()
                lib.cmsDoTransform(transform, source, output, n)
                results.append([tuple(output[i:i+3]) for i in range(0, 3*n, 3)])
            finally:
                lib.cmsDeleteTransform(transform)
        flags = []
        for first, second in zip(*results):
            if first == (12345,)*3 and second == (54321,)*3:
                flags.append(True)
            elif first == second:
                flags.append(False)
            else:
                raise ValueError("Inconsistent gamut alarm transform")
        return flags, lib.cmsGetEncodedCMMversion()
    finally:
        if source_profile and source_profile != srgb:
            lib.cmsCloseProfile(source_profile)
        if printer:
            lib.cmsCloseProfile(printer)
        if srgb:
            lib.cmsCloseProfile(srgb)
        lib.cmsDeleteContext(context)


def bounded_plain_stream(stream, limit):
    raw = stream.read_raw_bytes()
    filters = stream.get("/Filter")
    if len(raw) > MAX_PDF:
        raise ValueError("Encoded stream budget")
    if filters is None:
        data = raw
    elif str(filters) == "/FlateDecode" and "/DecodeParms" not in stream:
        inflater = zlib.decompressobj()
        data = inflater.decompress(raw, limit+1)
        if not inflater.eof or inflater.unconsumed_tail or inflater.unused_data:
            raise ValueError("Unsupported or oversized Flate stream")
    else:
        raise ValueError("Unsupported stream encoding")
    if len(data) > limit:
        raise ValueError("Decoded stream budget")
    return data


def image_rgb_samples(image, resources):
    """Only unmasked 8-bit RGB image streams with unambiguous PDF sample semantics."""
    width, height = image.get("/Width"), image.get("/Height")
    if type(width) is not int or type(height) is not int or not 1 <= width <= 8192 or not 1 <= height <= 8192 or width*height > MAX_PIXELS:
        raise ValueError("Unsupported image dimensions")
    if image.get("/BitsPerComponent") != 8 or image.get("/ImageMask", False) or any(k in image for k in ("/Mask", "/SMask", "/Alternates", "/Decode", "/SMaskInData")):
        raise ValueError("Unsupported image sample mapping")
    spaces = resources.get("/ColorSpace", pikepdf.Dictionary())
    space = image.get("/ColorSpace")
    if isinstance(space, pikepdf.Name) and str(space) != "/DeviceRGB":
        space = spaces.get(str(space))
    profile = None
    if isinstance(space, pikepdf.Name) and str(space) == "/DeviceRGB":
        if "/DefaultRGB" in spaces:
            raise ValueError("DefaultRGB override")
    elif isinstance(space, pikepdf.Array) and len(space) == 2 and str(space[0]) == "/ICCBased":
        stream = space[1]
        if not isinstance(stream, pikepdf.Stream) or stream.get("/N") != 3 or "/Range" in stream:
            raise ValueError("Unsupported ICCBased source")
        profile = bounded_plain_stream(stream, MAX_ICC)
        if not 128 <= len(profile) <= MAX_ICC or profile[16:20] != b"RGB " or profile[36:40] != b"acsp":
            raise ValueError("Unsupported embedded RGB profile")
    else:
        raise ValueError("Unsupported image color space")
    filters = image.get("/Filter")
    # Decode only a single supported filter. Do not silently interpret
    # JPEG CMYK, indexed data, masks or arbitrary chained filters as RGB.
    if filters is None or str(filters) == "/FlateDecode":
        data = bounded_plain_stream(image, width*height*3)
        if len(data) != width*height*3:
            raise ValueError("Unexpected RGB decoded length")
        pixels = Image.frombytes("RGB", (width,height), data)
    elif str(filters) == "/DCTDecode" and "/DecodeParms" not in image:
        data = image.read_raw_bytes()
        if len(data) > 16*1024*1024:
            raise ValueError("JPEG byte budget")
        with Image.open(io.BytesIO(data)) as decoded:
            if (decoded.format != "JPEG" or decoded.mode != "RGB" or decoded.size != (width,height) or
                    (not decoded.info.get("jfif") and decoded.info.get("adobe_transform") not in (0,1))):
                raise ValueError("Unsupported JPEG samples")
            pixels = decoded.copy()
    else:
        raise ValueError("Unsupported image filter")
    # Evenly spaced deterministic pixel-center samples; no resampling
    # or averaging (which could erase the original saturated colors).
    count = min(width*height, 256)
    positions = [((2*i+1)*width*height)//(2*count) for i in range(count)]
    samples = [tuple(v*257 for v in pixels.getpixel((pos % width, pos//width))) for pos in positions]
    return samples, profile, width, height


def scan_source_image_gamut(source, icc):
    """Resource references, not placements or a visible-pixel census."""
    records = []
    skipped = examined = decoded_pixels = 0
    truncated = False
    visits = 0
    deadline = time.monotonic() + 6
    seen = set()
    with pikepdf.Pdf.open(source, attempt_recovery=False) as pdf:
        def walk(resources, page_number, depth):
            nonlocal skipped, examined, decoded_pixels, truncated, visits
            if truncated:
                return
            visits += 1
            if depth > 12 or visits > 512 or time.monotonic() >= deadline:
                truncated = True
                return
            if not isinstance(resources, pikepdf.Dictionary):
                raise ValueError("Invalid image resources")
            xobjects = resources.get("/XObject", pikepdf.Dictionary())
            if not isinstance(xobjects, pikepdf.Dictionary):
                raise ValueError("Invalid XObject dictionary")
            for _, item in xobjects.items():
                if truncated:
                    break
                if not isinstance(item, pikepdf.Stream):
                    continue
                subtype = str(item.get("/Subtype"))
                if subtype == "/Form":
                    key = (page_number, item.objgen, resources.objgen)
                    # Direct resource dictionaries have no stable identity.
                    # Depth and visit budgets still bound their traversal.
                    if resources.is_indirect and key in seen:
                        continue
                    if resources.is_indirect:
                        seen.add(key)
                    walk(item.get("/Resources", resources), page_number, depth+1)
                elif subtype == "/Image":
                    if examined >= 128 or len(records) >= 32 or time.monotonic() >= deadline:
                        truncated = True
                        break
                    examined += 1
                    try:
                        w,h = item.get("/Width"),item.get("/Height")
                        if type(w) is not int or type(h) is not int or not 1 <= w*h <= MAX_PIXELS:
                            raise ValueError("Unsupported size")
                        if decoded_pixels + w*h > 8_000_000:
                            truncated = True
                            skipped += 1
                            break
                        # Charge attempted decodes too.
                        decoded_pixels += w*h
                        samples, profile, width, height = image_rgb_samples(item, resources)
                        flags, _ = gamut_flags(samples, icc, profile)
                        records.append({"page":page_number, "reference":examined, "width":width, "height":height,
                                        "sourceProfile":"embedded-rgb" if profile is not None else "assumed-srgb",
                                        **({"sourceIccSha256":sha(profile)} if profile is not None else {}),
                                        "samples":len(flags), "alarms":sum(flags)})
                    except Exception:
                        skipped += 1
        for number, page in enumerate(pdf.pages, 1):
            if truncated:
                break
            if number > 2000:
                truncated = True
                break
            node = page.obj
            for _ in range(64):
                if "/Resources" in node:
                    walk(node["/Resources"], number, 0)
                    break
                node = node.get("/Parent")
                if node is None:
                    break
            else:
                truncated = True
    return {"status":"sampled", "examinedReferences":examined, "skippedReferences":skipped,
            "truncated":truncated, "records":records}


def optional_source_image_gamut(source, icc):
    try:
        return scan_source_image_gamut(source, icc)
    except Exception:
        return {"status":"unavailable"}


def run_source_gamut(source, output, source_hash, icc_hash):
    """Internal optional press conversion stage, on the preconversion palette.
    Input files are generated by the same isolated worker in a private directory."""
    if sha(read_bounded(source, MAX_PDF)) != source_hash:
        raise ValueError("Source PDF digest mismatch")
    icc = read_bounded(source.parent / "output.icc", MAX_ICC)
    if sha(icc) != icc_hash:
        raise ValueError("ICC digest mismatch")
    mapping = json.loads(read_bounded(source.parent / "mapping.json", 2 * 1024 * 1024))
    palette = mapping["sourceGamutPalette"]
    skipped = mapping["sourceGamutSkipped"]
    if not isinstance(palette, list) or len(palette) > 256 or type(skipped) is not int or not 0 <= skipped <= 2_000_000:
        raise ValueError("Invalid palette evidence")
    rgbs = [tuple(entry["rgb16"]) for entry in palette]
    counts = [entry["declarations"] for entry in palette]
    if len(set(rgbs)) != len(rgbs) or any(type(n) is not int or not 1 <= n <= 2_000_000 for n in counts) or sum(counts) + skipped > 2_000_000:
        raise ValueError("Invalid palette count")
    flags, version = gamut_flags(rgbs, icc)
    report = {"protocol": "omi-source-gamut/1", "scope": "unmapped-device-rgb-declarations-assumed-srgb",
              "status": "scanned", "sourcePdfSha256": source_hash, "iccSha256": icc_hash,
              "engineVersion": version, "intent": "relative",
              "skippedRgbDeclarations": skipped,
              "colors": [{"rgb16": list(rgb), "declarations": count, "alarm": flag}
                         for rgb, count, flag in zip(rgbs, counts, flags)]}
    report["imageGamut"] = optional_source_image_gamut(source, icc)
    if sha(read_bounded(source, MAX_PDF)) != source_hash:
        raise ValueError("Source PDF changed")
    with output.open("x", encoding="utf-8") as file:
        json.dump(report, file)
    return report


GAMUT_MAP_MAX_PIXELS = 262144
GAMUT_MAP_DPI = 36


def source_page_gamut_geometry(source, page_number):
    with pikepdf.Pdf.open(source, attempt_recovery=False) as pdf:
        if not 1 <= page_number <= len(pdf.pages):
            raise ValueError("Invalid source page")
        page = pdf.pages[page_number - 1]
        box = list(map(float, page.mediabox))
        w, h = box[2]-box[0], box[3]-box[1]
        if float(page.obj.get("/UserUnit", 1)) != 1 or not all(math.isfinite(v) and 0 < v <= 1024 for v in (w,h)):
            raise ValueError("Unsupported source geometry")
        if (math.ceil(w*GAMUT_MAP_DPI/72)+1)*(math.ceil(h*GAMUT_MAP_DPI/72)+1) > GAMUT_MAP_MAX_PIXELS:
            raise ValueError("Source page exceeds gamut map budget")


def render_source_rgb(directory, page):
    env = {"PATH":"/usr/bin:/bin", "HOME":str(directory), "LANG":"C", "TMPDIR":str(directory)}
    version = subprocess.run([GS,"--version"],env=env,check=True,capture_output=True,text=True,timeout=2).stdout.strip()
    if not re.fullmatch(r"10\.\d+\.\d+",version):
        raise ValueError("Expected Ghostscript 10")
    profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    (directory/"srgb.icc").write_bytes(profile)
    args = [GS,"-q","-dSAFER","-dBATCH","-dNOPAUSE","-dPDFSTOPONERROR",
            f"-dFirstPage={page}",f"-dLastPage={page}","-sDEVICE=png16m",f"-r{GAMUT_MAP_DPI}",
            "-dShowAnnots=false","-dTextAlphaBits=1","-dGraphicsAlphaBits=1",
            "-sDefaultRGBProfile=srgb.icc","-sOutputICCProfile=srgb.icc",
            "--permit-file-read=srgb.icc","-sOutputFile=source.png","input.pdf"]
    with (directory/"render.log").open("wb") as log:
        proc=subprocess.run(args,cwd=directory,env=env,stdout=log,stderr=log,timeout=8,preexec_fn=child_limits)
    if proc.returncode or (directory/"render.log").stat().st_size:
        raise ValueError("Source RGB render failed or issued diagnostics")
    data=read_bounded(directory/"source.png",4*1024*1024)
    with Image.open(io.BytesIO(data)) as image:
        if image.format!="PNG" or image.mode!="RGB" or image.width*image.height>GAMUT_MAP_MAX_PIXELS:
            raise ValueError("Invalid source raster")
        return image.copy(),version


def run_source_gamut_map(source, output, page, source_hash, icc_hash):
    """First-page diagnostic pilot in the conversion worker; not a final-PDF overlay."""
    if output.exists() or output.is_symlink():
        raise ValueError("Output must not exist")
    data=read_bounded(source,MAX_PDF)
    if not data.startswith(b"%PDF-") or sha(data)!=source_hash:
        raise ValueError("Source PDF digest mismatch")
    icc=read_bounded(source.parent/"output.icc",MAX_ICC)
    if sha(icc)!=icc_hash:
        raise ValueError("ICC digest mismatch")
    with tempfile.TemporaryDirectory(prefix="omi-source-map-") as temp:
        directory=Path(temp)
        pdf=directory/"input.pdf"
        pdf.write_bytes(data)
        source_page_gamut_geometry(pdf,page)
        image,version=render_source_rgb(directory,page)
        rgb=image.tobytes()
        # Deduplicate exact raster colors before native proofing. Every raster
        # pixel is classified, including colors that occur only once.
        colors=list(dict.fromkeys(zip(rgb[0::3],rgb[1::3],rgb[2::3])))
        flags,engine=gamut_flags([tuple(v*257 for v in color) for color in colors],icc,pixel_map=True)
        alarm_colors={color for color,flag in zip(colors,flags) if flag}
        count=image.width*image.height
        mask=bytearray((count+7)//8)
        alarms=0
        for index,color in enumerate(zip(rgb[0::3],rgb[1::3],rgb[2::3])):
            if color in alarm_colors:
                mask[index//8] |= 1 << (7-index%8)
                alarms+=1
        if sha(read_bounded(source,MAX_PDF))!=source_hash:
            raise ValueError("Source PDF changed")
        report={"protocol":"omi-source-gamut-map/1","scope":"preconversion-composite-srgb-raster",
                "status":"rendered","sourcePdfSha256":source_hash,"iccSha256":icc_hash,
                "page":page,"dpi":GAMUT_MAP_DPI,"width":image.width,"height":image.height,
                "pixelCount":count,"alarmPixels":alarms,"engineVersion":engine,"ghostscript":version,
                "rgbSha256":sha(rgb),"maskSha256":sha(mask)}
        preview={"rgbBase64":base64.b64encode(rgb).decode("ascii"),
                 "maskBase64":base64.b64encode(mask).decode("ascii")}
        with output.open("x",encoding="utf-8") as file:
            json.dump({"report":report,"preview":preview},file,separators=(",",":"))
        return report


def validated_monitor_profile(data):
    # Display-class RGB profile, not a device link or arbitrary input/output profile.
    if (not 132 <= len(data) <= MAX_ICC or int.from_bytes(data[:4],"big") != len(data)
            or data[12:20] != b"mntrRGB " or data[20:24] not in (b"XYZ ",b"Lab ")
            or data[36:40] != b"acsp"):
        raise ValueError("Unsupported monitor ICC")
    count=int.from_bytes(data[128:132],"big")
    if not 1 <= count <= 1024 or 132+12*count > len(data):
        raise ValueError("Invalid ICC tag table")
    for pos in range(132,132+12*count,12):
        start=int.from_bytes(data[pos+4:pos+8],"big")
        size=int.from_bytes(data[pos+8:pos+12],"big")
        if start%4 or start<132+12*count or size<8 or start+size>len(data):
            raise ValueError("Invalid ICC tag extent")
    return ImageCms.getOpenProfile(io.BytesIO(data))


def run_monitor_proof(source, output, page, pdf_hash, icc_hash, spot_count, monitor_path, monitor_hash):
    """Offline ICC-tagged proof, NOT direct device drive or display calibration."""
    if output.exists() or output.is_symlink() or spot_count != 0:
        raise ValueError("Monitor proof requires a new output and process-only PDF")
    monitor=read_bounded(monitor_path,MAX_ICC)
    if sha(monitor)!=monitor_hash:
        raise ValueError("Monitor ICC digest mismatch")
    display=validated_monitor_profile(monitor)
    data=read_bounded(source,MAX_PDF)
    if sha(data)!=pdf_hash or not data.startswith(b"%PDF-"):
        raise ValueError("Reviewed PDF digest mismatch")
    with tempfile.TemporaryDirectory(prefix=".omi-monitor-",dir=output.parent) as temp:
        directory=Path(temp)
        pdf=directory/"input.pdf"
        pdf.write_bytes(data)
        icc=embedded_profile_and_size(pdf,page)
        if sha(icc)!=icc_hash:
            raise ValueError("Reviewed ICC digest mismatch")
        (directory/"output.icc").write_bytes(icc)
        version=render_separations(directory,page)
        expected={"page.tif",*(f"page({plate}).tif" for plate in PLATES)}
        if {p.name for p in directory.glob("*.tif")}!=expected:
            raise ValueError("Unsupported spot or missing process plate")
        planes=[]
        for plate in PLATES:
            planes.append(load_plate(directory/f"page({plate}).tif",planes[0].size if planes else None))
        cmyk=Image.merge("CMYK",tuple(ImageOps.invert(plane) for plane in planes))
        printer=ImageCms.getOpenProfile(io.BytesIO(icc))
        result=directory/"result"
        result.mkdir(mode=0o700)
        for label,intent in (("relative",ImageCms.Intent.RELATIVE_COLORIMETRIC),("absolute",ImageCms.Intent.ABSOLUTE_COLORIMETRIC)):
            # Use explicit profile transform and embed its exact destination ICC.
            transform=ImageCms.buildTransformFromOpenProfiles(printer,display,"CMYK","RGB",renderingIntent=intent)
            rgb=ImageCms.applyTransform(cmyk,transform)
            rgb.save(result/f"monitor-{label}.png",icc_profile=monitor)
        artifacts=sorted(result.iterdir())
        if sum(p.stat().st_size for p in artifacts)>MAX_BUNDLE_BYTES-65536:
            raise ValueError("Monitor proof output exceeds budget")
        report={"protocol":"omi-monitor-proof/1","scope":"icc-tagged-monitor-rgb-advisory",
                "pdfSha256":pdf_hash,"iccSha256":icc_hash,"monitorIccSha256":monitor_hash,
                "page":page,"dpi":DPI,"width":cmyk.width,"height":cmyk.height,
                "ghostscript":version,"pillowLittleCms":str(ImageCms.core.littlecms_version),
                "artifacts":{p.name:sha(read_bounded(p,MAX_ARTIFACT_BYTES)) for p in artifacts}}
        if sha(read_bounded(source,MAX_PDF))!=pdf_hash or sha(read_bounded(monitor_path,MAX_ICC))!=monitor_hash:
            raise ValueError("Input changed during monitor proof")
        (result/"monitor-report.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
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
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--compare-overprint", action="store_true", help="Offline two-pass process-only ExtGState comparison")
    modes.add_argument("--source-gamut", action="store_true", help="Internal preconversion RGB palette gamut check")
    modes.add_argument("--source-gamut-map", action="store_true", help="Internal source composite RGB page gamut map")
    modes.add_argument("--monitor-proof", action="store_true", help="Offline ICC-tagged monitor proof")
    parser.add_argument("--monitor-icc", type=Path)
    parser.add_argument("--monitor-icc-sha256")
    args = parser.parse_args()
    if os.geteuid() == 0:
        parser.error("Use a dedicated unprivileged sandbox account, never root")
    if not all(re.fullmatch(r"[a-f0-9]{64}", v) for v in (args.pdf_sha256, args.icc_sha256)):
        parser.error("Expected lowercase SHA-256 digests")
    if args.monitor_proof:
        if not args.monitor_icc or not re.fullmatch(r"[a-f0-9]{64}",args.monitor_icc_sha256 or ""):
            parser.error("Monitor profile and SHA-256 required")
    elif args.monitor_icc is not None or args.monitor_icc_sha256 is not None:
        parser.error("Monitor options require --monitor-proof")
    try:
        if args.monitor_proof:
            run_monitor_proof(args.pdf,args.output,args.page,args.pdf_sha256,args.icc_sha256,args.spot_count,args.monitor_icc,args.monitor_icc_sha256)
        elif args.source_gamut_map:
            run_source_gamut_map(args.pdf,args.output,args.page,args.pdf_sha256,args.icc_sha256)
        elif args.source_gamut:
            run_source_gamut(args.pdf, args.output, args.pdf_sha256, args.icc_sha256)
        else:
            operation = run_overprint_comparison if args.compare_overprint else run_proof
            operation(args.pdf, args.output, args.page, args.pdf_sha256, args.icc_sha256, args.spot_count, args.tac_limit)
    except Exception:
        parser.exit(1, "Proof pilot failed; no approved proof output. Check the operator inputs and isolated renderer.\n")
    if args.monitor_proof:
        print("Advisory ICC-tagged monitor proof completed.")
        return
    if args.source_gamut_map:
        print("Advisory source page gamut map completed.")
        return
    if args.source_gamut:
        print("Advisory source palette gamut check completed.")
        return
    print("Advisory comparison completed; inspect comparison-report.json." if args.compare_overprint else
          "Advisory proof pilot completed; inspect proof-report.json.")


if __name__ == "__main__":
    main()
