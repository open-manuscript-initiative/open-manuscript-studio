#!/usr/bin/env python3
"""Independent, read-only OMI press checks. NOT a complete ISO 15930 validator."""
import argparse
import hashlib
import io
import json
import math
import os
from pathlib import Path
import sys
import zlib

import pikepdf
from PIL import Image, ImageCms

LIMIT = 64 * 1024 * 1024
CHECKS = ("syntax", "encryption", "identification", "output-intent",
          "page-boxes", "font-programs", "attachments", "icc-transform",
          "color-spaces", "transparency")


def digest(path):
    h = hashlib.sha256()
    size = 0
    with path.open("rb") as stream:
        while chunk := stream.read(256 * 1024):
            size += len(chunk)
            if size > LIMIT:
                raise ValueError("size")
            h.update(chunk)
    if not size:
        raise ValueError("empty")
    return h.hexdigest()


def rect(value):
    if len(value) != 4:
        raise ValueError("box")
    a = tuple(float(n) for n in value)
    if not all(math.isfinite(n) for n in a) or a[0] >= a[2] or a[1] >= a[3]:
        raise ValueError("box")
    return a


def contains(outer, inner):
    return (outer[0] <= inner[0] and outer[1] <= inner[1]
            and outer[2] >= inner[2] and outer[3] >= inner[3])


def check_boxes(pdf):
    if not len(pdf.pages):
        return False
    for page in pdf.pages:
        obj = page.obj
        # OMI delivery requires explicit trim, rather than the alternative ArtBox.
        if "/TrimBox" not in obj or "/ArtBox" in obj or "/BleedBox" not in obj:
            return False
        media, crop = rect(page.mediabox), rect(page.cropbox)
        trim, bleed = rect(obj["/TrimBox"]), rect(obj["/BleedBox"])
        if not (contains(media, crop) and contains(crop, bleed) and contains(bleed, trim)):
            return False
    return True


def check_intent(pdf):
    intents = pdf.Root.get("/OutputIntents", [])
    if len(intents) != 1:
        return False
    intent = intents[0]
    if str(intent.get("/S", "")) != "/GTS_PDFX" or not str(intent.get("/OutputConditionIdentifier", "")).strip():
        return False
    profile = intent.get("/DestOutputProfile")
    if not isinstance(profile, pikepdf.Stream) or int(profile.get("/N", 0)) != 4:
        return False
    # Header sanity only: this does not verify ICC tag semantics or colorimetry.
    data = profile.read_bytes()
    return (132 <= len(data) <= 8 * 1024 * 1024
            and int.from_bytes(data[:4], "big") == len(data)
            and data[12:16] == b"prtr" and data[16:20] == b"CMYK"
            and data[36:40] == b"acsp")



def check_icc_transform(pdf):
    if not check_intent(pdf):
        return False
    data = pdf.Root.OutputIntents[0].DestOutputProfile.read_bytes()
    count = int.from_bytes(data[128:132], "big")
    end = 132 + count * 12
    if not count or count > 4096 or end > len(data):
        return False
    tags = set()
    for pos in range(132, end, 12):
        name = data[pos:pos + 4]
        offset = int.from_bytes(data[pos + 4:pos + 8], "big")
        size = int.from_bytes(data[pos + 8:pos + 12], "big")
        if name in tags or offset < end or size < 8 or offset + size > len(data):
            return False
        tags.add(name)
    try:
        profile = ImageCms.getOpenProfile(io.BytesIO(data))
        lab = ImageCms.createProfile("LAB")
        # Require a usable relative-colorimetric transform in both directions.
        # This is not a measurement of the actual printing condition.
        for src, dst, src_mode, dst_mode in ((profile, lab, "CMYK", "LAB"),
                                             (lab, profile, "LAB", "CMYK")):
            transform = ImageCms.buildTransform(src, dst, src_mode, dst_mode,
                                                renderingIntent=1)
            ImageCms.applyTransform(Image.new(src_mode, (1, 1)), transform)
    except (ImageCms.PyCMSError, OSError, ValueError):
        return False
    return True


def dictionaries(pdf):
    """Inspect direct dictionaries as well as indirect objects, with bounds."""
    seen = set()
    stack = [(obj, 0) for obj in pdf.objects]
    count = 0
    while stack:
        obj, depth = stack.pop()
        if not isinstance(obj, (pikepdf.Dictionary, pikepdf.Stream, pikepdf.Array)):
            continue
        if obj.is_indirect:
            if obj.objgen in seen:
                continue
            seen.add(obj.objgen)
        count += 1
        if depth > 64 or count > 500000:
            raise ValueError("object traversal limit")
        if isinstance(obj, pikepdf.Array):
            stack.extend((v, depth + 1) for v in obj)
        else:
            yield obj
            stack.extend((v, depth + 1) for v in obj.values())


def color_space_allowed(space, standard, depth=0):
    if depth > 16:
        raise ValueError("color space nesting")
    if isinstance(space, pikepdf.Array):
        if not len(space):
            return False
        kind = str(space[0])
        if kind == "/ICCBased":
            return (standard == "pdfx-4" and len(space) == 2
                    and isinstance(space[1], pikepdf.Stream)
                    and int(space[1].get("/N", 0)) in (1, 3, 4))
        if kind in ("/Indexed", "/I", "/Pattern"):
            if kind == "/Pattern" and len(space) == 1:
                return True
            return len(space) > 1 and color_space_allowed(space[1], standard, depth + 1)
        if kind in ("/Separation", "/DeviceN"):
            return len(space) >= 4 and color_space_allowed(space[2], standard, depth + 1)
        return standard == "pdfx-4" and kind in ("/CalGray", "/CalRGB", "/Lab") and len(space) == 2
    if not isinstance(space, pikepdf.Name):
        return False
    return str(space) in ("/DeviceGray", "/G", "/DeviceCMYK", "/CMYK", "/Pattern") or (
        standard == "pdfx-4" and str(space) in ("/DeviceRGB", "/RGB"))


def check_colors(pdf, standard):
    for obj in dictionaries(pdf):
        if "/ColorSpace" in obj:
            cs = obj["/ColorSpace"]
            # In resource dictionaries ColorSpace maps aliases to definitions.
            spaces = cs.values() if isinstance(cs, pikepdf.Dictionary) else [cs]
            if not all(color_space_allowed(v, standard) for v in spaces):
                return False
        if str(obj.get("/S", "")) == "/Transparency" and "/CS" in obj:
            if not color_space_allowed(obj["/CS"], standard):
                return False
    if standard != "pdfx-1a":
        return True
    streams = list(pdf.pages)
    for obj in dictionaries(pdf):
        if isinstance(obj, pikepdf.Stream) and (
            str(obj.get("/Subtype", "")) == "/Form" or obj.get("/PatternType") == 1
        ):
            streams.append(obj)
        if str(obj.get("/Subtype", "")) == "/Type3":
            streams.extend(obj.get("/CharProcs", {}).values())
    for stream in streams:
        for instruction in pikepdf.parse_content_stream(stream, operators="rg RG cs CS BI ID EI"):
            op = str(instruction.operator)
            if op in ("rg", "RG"):
                return False
            if op in ("cs", "CS") and str(instruction.operands[0]) in (
                "/DeviceRGB", "/RGB", "/CalRGB", "/CalGray", "/Lab", "/ICCBased"
            ):
                return False
            if op == "INLINE IMAGE":
                # Named or ambiguous inline image spaces need a deeper check.
                # Refuse an unsupported representation rather than assert success.
                image = instruction.iimage
                if not image.image_mask and image.colorspace not in ('/DeviceGray', '/DeviceCMYK', '/G', '/CMYK'):
                    return False
    return True


def check_transparency(pdf, standard):
    for obj in dictionaries(pdf):
        if str(obj.get("/S", "")) == "/Transparency" and standard == "pdfx-1a":
            return False
        if "/SMask" in obj and str(obj["/SMask"]) != "/None":
            if standard == "pdfx-1a":
                return False
            if not isinstance(obj["/SMask"], (pikepdf.Dictionary, pikepdf.Stream)):
                return False
        if "/SMaskInData" in obj:
            val = int(obj["/SMaskInData"])
            if val not in (0, 1, 2) or (standard == "pdfx-1a" and val != 0):
                return False
        for key in ("/ca", "/CA"):
            if key in obj:
                alpha = float(obj[key])
                if not math.isfinite(alpha) or not 0 <= alpha <= 1:
                    return False
                if standard == "pdfx-1a" and alpha != 1:
                    return False
        if "/BM" in obj:
            modes = obj["/BM"]
            modes = modes if isinstance(modes, pikepdf.Array) else [modes]
            if not len(modes) or not all(isinstance(mode, pikepdf.Name) for mode in modes):
                return False
            if standard == "pdfx-1a" and any(str(mode) not in ("/Normal", "/Compatible") for mode in modes):
                return False
    return True


def check_fonts(pdf):
    # Conservative OMI policy: inspect stored font dictionaries (including
    # descendants), including the embedded glyph streams of Type 3 fonts.
    for obj in dictionaries(pdf):
        if not isinstance(obj, pikepdf.Dictionary) or str(obj.get("/Type", "")) != "/Font":
            continue
        subtype = str(obj.get("/Subtype", ""))
        if subtype == "/Type3":
            programs = obj.get("/CharProcs")
            if not isinstance(programs, pikepdf.Dictionary) or not len(programs) or not all(
                isinstance(program, pikepdf.Stream) for program in programs.values()
            ):
                return False
            continue
        if subtype == "/Type0":
            descendants = obj.get("/DescendantFonts", [])
            if not len(descendants):
                return False
            fonts = descendants
        else:
            fonts = [obj]
        for font in fonts:
            desc = font.get("/FontDescriptor")
            if desc is None or not any(isinstance(desc.get(k), pikepdf.Stream)
                                       for k in ("/FontFile", "/FontFile2", "/FontFile3")):
                return False
    return True


def check_attachments(pdf):
    names = pdf.Root.get("/Names", {})
    if "/EmbeddedFiles" in names or "/AF" in pdf.Root:
        return False
    for obj in dictionaries(pdf):
        if isinstance(obj, (pikepdf.Dictionary, pikepdf.Stream)):
            if str(obj.get("/Type", "")) == "/EmbeddedFile" or "/EF" in obj or "/AF" in obj:
                return False
    return True



def production_metrics(pdf):
    """Bounded observations, not a RIP simulation or a PDF/X pass criterion."""
    out = {"scope": "observations", "status": "sampled",
           "vectorCmykOperatorCount": 0, "maxExplicitVectorCmykPercent": None,
           "imagePlacementCount": 0, "minImageAxisDpi": None,
           "sampledCmykImageCount": 0, "maxSampledCmykPercent": None,
           "unsampledImageCount": 0, "unsupportedPlacementCount": 0,
           "overprintStateCount": 0, "invalidOverprintStateCount": 0}
    identity = (1., 0., 0., 1.)
    sampled = set()
    budget = 1000000
    pixel_budget = 1000000

    def maximum(key, value):
        out[key] = value if out[key] is None else max(out[key], value)

    def compose(m, n):
        a,b,c,d = m
        e,f,g,h = n
        result = (a*e+c*f, b*e+d*f, a*g+c*h, b*g+d*h)
        if not all(math.isfinite(x) for x in result):
            raise ValueError("matrix")
        return result

    def sample_image(obj, resources):
        nonlocal pixel_budget
        key = (obj.objgen, '/DefaultCMYK' in resources.get('/ColorSpace', {}))
        if key in sampled:
            return
        sampled.add(key)
        w,h = int(obj.Width), int(obj.Height)
        # Exact samples for bounded default-decode DeviceCMYK images.
        # Only unfiltered or single Flate streams without predictors.
        if (str(obj.get("/ColorSpace", "")) != "/DeviceCMYK"
            or "/DefaultCMYK" in resources.get("/ColorSpace", {})
            or int(obj.get("/BitsPerComponent", 0)) != 8
            or any(k in obj for k in ("/DecodeParms", "/Decode", "/Mask", "/SMask"))
            or w <= 0 or h <= 0 or w*h > pixel_budget):
            out["unsampledImageCount"] += 1
            return
        expected = 4*w*h
        filters = str(obj.get("/Filter", ""))
        if filters not in ("", "/FlateDecode") or not 0 < int(obj.get("/Length", 0)) <= 4*1024*1024:
            out["unsampledImageCount"] += 1
            return
        raw = obj.read_raw_bytes()
        if len(raw) > 4*1024*1024:
            out["unsampledImageCount"] += 1
            return
        if filters:
            try:
                decoder = zlib.decompressobj()
                raw = decoder.decompress(raw, expected+1)
                if not decoder.eof or decoder.unused_data or decoder.unconsumed_tail:
                    raise ValueError("incomplete or excess image data")
            except (ValueError, zlib.error):
                out["unsampledImageCount"] += 1
                return
        if len(raw) != expected:
            out["unsampledImageCount"] += 1
            return
        pixel_budget -= w*h
        value = max(sum(raw[i:i+4]) for i in range(0, len(raw), 4))*100/255
        maximum("maxSampledCmykPercent", round(value, 3))
        out["sampledCmykImageCount"] += 1

    def placement(w,h,m,unit):
        x,y = math.hypot(m[0],m[1])*unit, math.hypot(m[2],m[3])*unit
        if min(w,h,x,y) <= 0 or abs(m[0]*m[3]-m[1]*m[2]) == 0:
            out["unsupportedPlacementCount"] += 1
            return
        dpi = min(72*w/x, 72*h/y)
        if not math.isfinite(dpi) or dpi > 1e9:
            out["unsupportedPlacementCount"] += 1
            return
        out["imagePlacementCount"] += 1
        key = "minImageAxisDpi"
        value = round(dpi, 3)
        out[key] = value if out[key] is None else min(out[key],value)

    def walk(stream, resources, m, unit, active, depth, fill='/DeviceGray', stroke='/DeviceGray'):
        nonlocal budget
        if depth > 32:
            raise ValueError("form depth")
        states = []
        for ins in pikepdf.parse_content_stream(stream):
            budget -= 1
            if budget < 0:
                raise ValueError("instruction budget")
            op = str(ins.operator)
            if op == "INLINE IMAGE":
                image = ins.iimage
                placement(int(image.width), int(image.height), m, unit)
                out["unsampledImageCount"] += 1
                continue
            args = ins.operands
            if op == "q":
                states.append((m, fill, stroke))
            elif op == "Q":
                if not states:
                    raise ValueError("unbalanced graphics state")
                m,fill,stroke = states.pop()
            elif op == "cm":
                m = compose(m, tuple(float(v) for v in args[:4]))
            elif op in ("cs","CS"):
                name = str(args[0])
                resolved = resources.get("/ColorSpace", {}).get(name, args[0])
                if op == "cs":
                    fill = str(resolved)
                else:
                    stroke = str(resolved)
            elif op in ("g","rg","G","RG"):
                if op.islower():
                    fill = "/DeviceGray" if op == "g" else "/DeviceRGB"
                else:
                    stroke = "/DeviceGray" if op == "G" else "/DeviceRGB"
            elif op in ("k","K","sc","scn","SC","SCN"):
                if op == "k":
                    fill = "/DeviceCMYK"
                elif op == "K":
                    stroke = "/DeviceCMYK"
                cs = fill if op.islower() else stroke
                if cs == "/DeviceCMYK" and "/DefaultCMYK" not in resources.get("/ColorSpace", {}):
                    vals = tuple(float(v) for v in args)
                    if len(vals) == 4 and all(math.isfinite(v) and 0 <= v <= 1 for v in vals):
                        out["vectorCmykOperatorCount"] += 1
                        maximum("maxExplicitVectorCmykPercent", round(100*sum(vals),3))
            elif op == "Do":
                obj = resources.get("/XObject", {}).get(str(args[0]))
                if obj is None:
                    out["unsupportedPlacementCount"] += 1
                    continue
                subtype = str(obj.get("/Subtype", ""))
                if subtype == "/Image":
                    placement(int(obj.Width),int(obj.Height),m,unit)
                    sample_image(obj, resources)
                elif subtype == "/Form":
                    key = obj.objgen
                    if key in active:
                        raise ValueError("form cycle")
                    fm = tuple(float(v) for v in obj.get("/Matrix", [1,0,0,1,0,0])[:4])
                    walk(obj, obj.get("/Resources", resources), compose(m,fm), unit, active|{key}, depth+1, fill, stroke)
                else:
                    out["unsupportedPlacementCount"] += 1

    try:
        for obj in dictionaries(pdf):
            if any(k in obj for k in ("/OP","/op","/OPM")):
                out["overprintStateCount"] += 1
                if (any(k in obj and type(obj[k]) is not bool for k in ("/OP","/op"))
                    or ("/OPM" in obj and (type(obj["/OPM"]) is not int or obj["/OPM"] not in (0,1)))):
                    out["invalidOverprintStateCount"] += 1
        for page in pdf.pages:
            unit = float(page.obj.get("/UserUnit",1))
            if not math.isfinite(unit) or unit <= 0:
                raise ValueError("UserUnit")
            walk(page, page.resources or {}, identity, unit, set(), 0)
    except Exception:
        out["status"] = "incomplete"
    if out["unsupportedPlacementCount"] or out["unsampledImageCount"]:
        out["status"] = "incomplete"
    return out


def inspect(path, standard):
    results = dict.fromkeys(CHECKS, "not-run")
    report = {"protocol": "omi-partial-preflight/1", "scope": "partial",
              "standard": standard, "sha256": digest(path),
              "engine": "pikepdf", "version": pikepdf.__version__, "checks": results,
              "status": "error"}
    try:
        with pikepdf.Pdf.open(path, attempt_recovery=False) as pdf:
            def check(name, fn):
                try:
                    results[name] = "passed" if fn() else "failed"
                except Exception:
                    results[name] = "error"

            check("syntax", lambda: not pdf.check_pdf_syntax())
            check("encryption", lambda: not pdf.is_encrypted)
            def identification():
                info = pdf.docinfo
                target = "PDF/X-4" if standard == "pdfx-4" else "PDF/X-1:2001"
                return (str(info.get("/GTS_PDFXVersion", "")) == target
                        and str(info.get("/Trapped", "")) in ("/True", "/False")
                        and (standard != "pdfx-1a" or
                             str(info.get("/GTS_PDFXConformance", "")) == "PDF/X-1a:2001"))
            check("identification", identification)
            check("output-intent", lambda: check_intent(pdf))
            check("page-boxes", lambda: check_boxes(pdf))
            check("font-programs", lambda: check_fonts(pdf))
            check("attachments", lambda: check_attachments(pdf))
            check("icc-transform", lambda: check_icc_transform(pdf))
            check("color-spaces", lambda: check_colors(pdf, standard))
            check("transparency", lambda: check_transparency(pdf, standard))
            report["productionMetrics"] = production_metrics(pdf)
    except pikepdf.PasswordError:
        results["encryption"] = "failed"
    except pikepdf.PdfError:
        results["syntax"] = "failed"
    except Exception:
        pass
    if digest(path) != report["sha256"]:
        raise ValueError("input changed")
    values = results.values()
    report["status"] = ("error" if "error" in values else "failed" if "failed" in values
                        else "passed" if all(v == "passed" for v in values) else "error")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("standard", choices=("pdfx-4", "pdfx-1a"))
    parser.add_argument("pdf", type=Path)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    try:
        if args.pdf.resolve() == args.report.resolve():
            raise ValueError("same input/output")
        result = inspect(args.pdf, args.standard)
        # Exclusive creation prevents accidental replacement, symlink following
        # or overwriting the manuscript. A fresh report path is required.
        fd = os.open(args.report, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            json.dump(result, out, sort_keys=True)
            out.write("\n")
        return {"passed": 0, "failed": 1, "error": 2}[result["status"]]
    except Exception:
        print("Partial preflight could not complete.", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
