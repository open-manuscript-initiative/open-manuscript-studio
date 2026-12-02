#!/usr/bin/env python3
"""Independent, read-only OMI press checks. NOT a complete ISO 15930 validator."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import sys

import pikepdf

LIMIT = 64 * 1024 * 1024
CHECKS = ("syntax", "encryption", "identification", "output-intent",
          "page-boxes", "font-programs", "attachments")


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


def check_fonts(pdf):
    # Conservative OMI policy: inspect stored font dictionaries (including
    # descendants), not just page-level resources. Type 3 has no font program.
    for obj in pdf.objects:
        if not isinstance(obj, pikepdf.Dictionary) or str(obj.get("/Type", "")) != "/Font":
            continue
        subtype = str(obj.get("/Subtype", ""))
        if subtype == "/Type3":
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
    for obj in pdf.objects:
        if isinstance(obj, (pikepdf.Dictionary, pikepdf.Stream)):
            if str(obj.get("/Type", "")) == "/EmbeddedFile" or "/EF" in obj or "/AF" in obj:
                return False
    return True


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
