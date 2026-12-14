#!/usr/bin/env python3
"""Inspect *used* PDF drawing objects, never byte-search compressed PDF data.

This is structural evidence, not visual equivalence, font-shape verification or
an ISO/PDF-X certificate. Compare rendered pages as a separate test. Definitions
follow ISO 32000-1, clauses 7.8, 8.5, 8.7, 8.9, 8.10, 9.4 and 11.6:
https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf
ContentStream parsing: https://pypdf.readthedocs.io/en/stable/modules/generic.html
PDF/X-4 version basis: https://pdfa.org/technical-side-and-requirements-of-pdfx/

Example manifest (page numbers start at one):
{"page_count": 1, "page_size_mm": [210, 297], "cases": [
  {"id": "outlines", "page": 1, "requirements": {
    "painted_paths": {"min": 1}, "curves": {"min": 1},
    "images": {"max": 0}, "text_shows": {"max": 0}}}]}

Optional page_size_tolerance_mm defaults to 0.5 mm. Page size means the effective
TrimBox (CropBox/MediaBox fallback), with UserUnit and Rotate applied. Document
checks include minimum PDF versions for observed live transparency (1.4) and
declared PDF/X-4 (1.6); these narrow checks are not ISO conformance validation.
An opacity_values requirement is the exact set of fractional (0 < alpha < 1)
paint alpha values, compared with an absolute tolerance of 1e-6. Merely declaring
an ExtGState, or finding the expected alpha alongside an unexpected one, is not
sufficient. Opaque defaults are excluded from this set.

Exit: 0 = no failed requirements (unverified is reported); 1 = failed
requirement; 2 = unverified with --require-verified, or invalid CLI/manifest.
Missing input never produces a pass. Unused fonts, images, masks and shadings
do not satisfy requirements. Neither do curves discarded with the n operator.
"""

from __future__ import annotations

import argparse
from collections import Counter
from copy import copy
import hashlib
import io
import json
import math
from pathlib import Path
import platform
import sys
from typing import Any

import pypdf
from pypdf import PdfReader
from pypdf.generic import (
    ArrayObject, ContentStream, DictionaryObject, IndirectObject, NameObject,
    NullObject, StreamObject,
)


SCHEMA = "omi.pdf-vector-fidelity.inspection/v1"
MAX_BYTES = 64 * 1024 * 1024
MAX_PAGES = 256
MAX_DEPTH = 32
MAX_OPERATIONS = 1_000_000
MAX_EVIDENCE = 500
OPACITY_TOLERANCE = 1e-6
METRICS = (
    "painted_paths", "curves", "clips", "evenodd", "opacity", "soft_masks",
    "images", "inline_images", "image_masks", "text_shows", "painted_text",
    "shadings", "form_invocations", "tiling_patterns", "transparency_groups",
)
PATH_PAINT = {b"S", b"s", b"f", b"F", b"f*", b"B", b"B*", b"b", b"b*"}
FILL_PAINT = {b"f", b"F", b"f*", b"B", b"B*", b"b", b"b*"}
STROKE_PAINT = {b"S", b"s", b"B", b"B*", b"b", b"b*"}
KNOWN_IGNORED = {
    b"w", b"J", b"j", b"M", b"d", b"ri", b"i", b"cm",
    b"BT", b"ET", b"Tc", b"Tw", b"Tz", b"TL", b"Ts", b"Td", b"TD",
    b"Tm", b"T*", b"d0", b"d1", b"MP", b"DP", b"BMC", b"EMC",
}
LIMITATIONS = [
    "Structural evidence only: no proof of visual equivalence, exact glyph contours, colour accuracy or PDF/X conformance.",
    "Counts include executed Form, pattern and soft-mask content; unused resources are excluded.",
    "Clipping, transforms and occlusion can hide existing geometry; a separate rendered comparison is required.",
    "Tiling patterns and soft masks are inspected once per invocation, not once per rendered pixel/tile.",
]


def resolved(value: Any) -> Any:
    return value.get_object() if isinstance(value, IndirectObject) else value


def object_ref(value: Any) -> str:
    ref = value if isinstance(value, IndirectObject) else getattr(value, "indirect_reference", None)
    return f"{ref.idnum} {ref.generation} R" if isinstance(ref, IndirectObject) else "direct"


def object_key(value: Any) -> tuple:
    ref = value if isinstance(value, IndirectObject) else getattr(value, "indirect_reference", None)
    return (ref.idnum, ref.generation) if isinstance(ref, IndirectObject) else ("direct", id(value))


def number(value: Any) -> float:
    result = float(value)
    if not math.isfinite(result):
        raise ValueError("non-finite number")
    return result


def is_true(value: Any) -> bool:
    return bool(getattr(value, "value", value))


def initial_state() -> dict:
    return {"ca": 1.0, "CA": 1.0, "smask": None, "font": None, "text_mode": 0,
            "fill_space": "/DeviceGray", "stroke_space": "/DeviceGray",
            "fill_pattern": None, "stroke_pattern": None, "blend": "/Normal"}


def pdf_version(value: Any) -> tuple[int, int] | None:
    raw = str(value).removeprefix("%PDF-").removeprefix("/")
    parts = raw.split(".")
    if len(parts) != 2 or not all(part.isdigit() for part in parts):
        return None
    major, minor = (int(part) for part in parts)
    return (major, minor) if major >= 1 else None


def version_text(value: tuple[int, int] | None) -> str | None:
    return ".".join(str(part) for part in value) if value is not None else None


def page_size(page: Any) -> dict:
    """Physical trim dimensions, including PDF page rotation and UserUnit."""
    for key in ("/TrimBox", "/CropBox", "/MediaBox"):
        if key in page:
            box = [number(coordinate) for coordinate in page[key]]
            break
    else:
        raise ValueError("page has no effective trim box")
    if len(box) != 4:
        raise ValueError("page box must have four coordinates")
    unit, rotation = number(page.get("/UserUnit", 1)), number(page.get("/Rotate", 0))
    if unit <= 0 or rotation % 90:
        raise ValueError("invalid UserUnit or page rotation")
    width, height = (box[2] - box[0]) * unit, (box[3] - box[1]) * unit
    if width <= 0 or height <= 0:
        raise ValueError("page box has nonpositive dimensions")
    if rotation % 180:
        width, height = height, width
    return {"box": key[1:], "user_unit": unit, "rotation": int(rotation) % 360,
            "size_mm": [width * 25.4 / 72, height * 25.4 / 72]}


class PageInspector:
    def __init__(self, reader: PdfReader, index: int):
        self.reader = reader
        self.index = index
        self.metrics = Counter({name: 0 for name in METRICS})
        self.operators: Counter = Counter()
        self.shading_types: set[int] = set()
        self.opacity_values: set[float] = set()
        self.blend_modes: set[str] = set()
        self.evidence: list[dict] = []
        self.issues: list[dict] = []
        self.active: set[tuple] = set()
        self.operations = 0
        self.decoded_bytes = 0
        self.transparency_used = False

    def issue(self, code: str, where: str, detail: str = "") -> None:
        item = {"code": code, "location": where, "detail": detail}
        if item not in self.issues and len(self.issues) < MAX_EVIDENCE:
            self.issues.append(item)

    def record(self, kind: str, where: str, obj: Any = None, **details: Any) -> None:
        if len(self.evidence) < MAX_EVIDENCE:
            self.evidence.append({"kind": kind, "location": where,
                                  "object": object_ref(obj), **details})

    def resource(self, resources: Any, category: str, name: Any, where: str) -> Any:
        resources = resolved(resources)
        group = resolved(resources.get(category)) if isinstance(resources, DictionaryObject) else None
        value = group.get(str(name)) if isinstance(group, DictionaryObject) else None
        if value is None:
            self.issue("missing-resource", where, f"{category} {name}")
        return value

    def apply_gstate(self, state: dict, value: Any, where: str) -> None:
        obj = resolved(value)
        if not isinstance(obj, DictionaryObject):
            self.issue("invalid-graphics-state", where)
            return
        for key in ("ca", "CA"):
            if "/" + key in obj:
                alpha = number(obj["/" + key])
                if not 0 <= alpha <= 1:
                    self.issue("invalid-alpha", where, str(alpha))
                state[key] = alpha
        if "/SMask" in obj:
            mask = obj["/SMask"]
            state["smask"] = None if str(mask) == "/None" else mask
        if "/BM" in obj:
            state["blend"] = str(obj["/BM"])
        if "/Font" in obj:
            font = resolved(obj["/Font"])
            if isinstance(font, ArrayObject) and len(font) == 2:
                state["font"] = font[0]
            else:
                self.issue("invalid-state-font", where)
        self.record("graphics-state", where, value,
                    fill_alpha=state["ca"], stroke_alpha=state["CA"], blend=state["blend"])

    def effects(self, state: dict, resources: Any, where: str, depth: int,
                *, fill: bool = True, stroke: bool = False, own_mask: bool = False,
                patterns: bool = True) -> None:
        alphas = ([state["ca"]] if fill else []) + ([state["CA"]] if stroke else [])
        if any(alpha != 1 for alpha in alphas) or state["blend"] not in ("/Normal", "[/Normal]"):
            self.transparency_used = True
        if any(0 < alpha < 1 for alpha in alphas):
            self.metrics["opacity"] += 1
            self.opacity_values.update(alpha for alpha in alphas if 0 < alpha < 1)
            self.record("opacity-paint", where, alphas=alphas)
        self.blend_modes.add(state["blend"])
        if state["smask"] is not None and not own_mask:
            self.soft_mask(state["smask"], resources, where + "/SMask", depth + 1)
        if patterns:
            for mode, enabled in (("fill", fill), ("stroke", stroke)):
                if enabled and state[mode + "_pattern"] is not None:
                    self.pattern(state[mode + "_pattern"], resources, state,
                                 where + "/" + mode + "-pattern", depth + 1)

    def soft_mask(self, value: Any, resources: Any, where: str, depth: int) -> None:
        obj = resolved(value)
        if not isinstance(obj, DictionaryObject) or str(obj.get("/S")) not in ("/Alpha", "/Luminosity"):
            self.issue("invalid-soft-mask", where)
            return
        group = obj.get("/G")
        if group is None:
            self.issue("missing-soft-mask-group", where)
            return
        self.metrics["soft_masks"] += 1
        self.transparency_used = True
        self.record("soft-mask", where, value, subtype=str(obj["/S"]), group=object_ref(group))
        self.form(group, resources, initial_state(), where + "/G", depth, mask=True)

    def form(self, value: Any, resources: Any, state: dict, where: str,
             depth: int, *, mask: bool = False) -> None:
        obj = resolved(value)
        if not isinstance(obj, StreamObject) or str(obj.get("/Subtype")) != "/Form":
            self.issue("invalid-form", where)
            return
        if "/OC" in obj:
            self.issue("optional-content-visibility", where)
        self.metrics["form_invocations"] += 1
        group = resolved(obj.get("/Group"))
        transparent = isinstance(group, DictionaryObject) and str(group.get("/S")) == "/Transparency"
        if transparent:
            self.metrics["transparency_groups"] += 1
            self.transparency_used = True
        if mask and not transparent:
            self.issue("mask-group-not-transparency", where)
        self.record("form", where, value, transparency_group=transparent, soft_mask=mask)
        child_state = copy(state)
        # A transparency group is composited using the caller's alpha/mask;
        # its internal content starts with normal blend and unit alpha.
        if transparent:
            child_state.update(ca=1.0, CA=1.0, smask=None, blend="/Normal")
        before = self.paint_count()
        self.stream(value, obj.get("/Resources", resources), child_state, where, depth)
        if transparent and not mask and self.paint_count() > before:
            self.effects(state, resources, where + "/composite", depth, patterns=False)

    def paint_count(self) -> int:
        return sum(self.metrics[name] for name in ("painted_paths", "images", "shadings", "painted_text"))

    def image(self, value: Any, resources: Any, state: dict, where: str,
              depth: int, *, mask: bool = False) -> None:
        if depth > MAX_DEPTH:
            self.issue("depth-limit", where)
            return
        obj = resolved(value)
        if not isinstance(obj, StreamObject) or str(obj.get("/Subtype")) != "/Image":
            self.issue("invalid-image", where)
            return
        key = object_key(value)
        if key in self.active:
            self.issue("recursive-image", where)
            return
        self.active.add(key)
        try:
            width, height = int(obj.get("/Width", 0)), int(obj.get("/Height", 0))
            if width <= 0 or height <= 0:
                self.issue("invalid-image-size", where)
            if "/OC" in obj:
                self.issue("optional-content-visibility", where)
            self.metrics["images"] += 1
            if mask or is_true(obj.get("/ImageMask", False)):
                self.metrics["image_masks"] += 1
            self.record("image", where, value, width=width, height=height,
                        image_mask=mask or is_true(obj.get("/ImageMask", False)),
                        filter=str(obj.get("/Filter", "none")), colour_space=str(obj.get("/ColorSpace", "")))
            own_mask = obj.get("/SMask")
            if own_mask is not None and not isinstance(resolved(own_mask), NullObject):
                self.metrics["soft_masks"] += 1
                self.transparency_used = True
                self.image(own_mask, resources, initial_state(), where + "/SMask", depth + 1, mask=True)
            explicit_mask = resolved(obj.get("/Mask"))
            if isinstance(explicit_mask, StreamObject) and own_mask is None:
                self.image(explicit_mask, resources, initial_state(), where + "/Mask", depth + 1, mask=True)
            if int(obj.get("/SMaskInData", 0)) > 0:
                self.metrics["soft_masks"] += 1
                self.transparency_used = True
            if not mask:
                self.effects(state, resources, where, depth, own_mask=own_mask is not None, patterns=False)
        finally:
            self.active.remove(key)

    def shading(self, value: Any, where: str) -> None:
        obj = resolved(value)
        if not isinstance(obj, DictionaryObject):
            self.issue("invalid-shading", where)
            return
        kind = int(obj.get("/ShadingType", 0))
        if kind not in range(1, 8):
            self.issue("invalid-shading-type", where, str(kind))
            return
        self.metrics["shadings"] += 1
        self.shading_types.add(kind)
        self.record("shading", where, value, shading_type=kind,
                    colour_space=str(obj.get("/ColorSpace", "")))

    def pattern(self, value: Any, resources: Any, state: dict, where: str, depth: int) -> None:
        obj = resolved(value)
        if not isinstance(obj, DictionaryObject):
            self.issue("invalid-pattern", where)
            return
        kind = int(obj.get("/PatternType", 0))
        child_state = copy(state)
        child_state.update(fill_pattern=None, stroke_pattern=None, smask=None)
        if kind == 1 and isinstance(obj, StreamObject):
            self.metrics["tiling_patterns"] += 1
            self.record("tiling-pattern", where, value)
            self.stream(value, obj.get("/Resources", resources), child_state, where, depth)
        elif kind == 2:
            self.record("shading-pattern", where, value)
            if "/ExtGState" in obj:
                self.apply_gstate(child_state, obj["/ExtGState"], where + "/ExtGState")
            self.shading(obj.get("/Shading"), where + "/Shading")
            self.effects(child_state, resources, where, depth, patterns=False)
        else:
            self.issue("unsupported-pattern", where, str(kind))

    def font(self, value: Any, where: str) -> None:
        obj = resolved(value)
        if not isinstance(obj, DictionaryObject):
            self.issue("missing-text-font", where)
            return
        subtype = str(obj.get("/Subtype", ""))
        fonts = resolved(obj.get("/DescendantFonts", [])) if subtype == "/Type0" else [obj]
        embedded = []
        for font in fonts:
            font = resolved(font)
            descriptor = resolved(font.get("/FontDescriptor")) if isinstance(font, DictionaryObject) else None
            embedded.append(isinstance(descriptor, DictionaryObject)
                            and any(key in descriptor for key in ("/FontFile", "/FontFile2", "/FontFile3")))
        self.record("text-font", where, value, subtype=subtype,
                    base_font=str(obj.get("/BaseFont", "")), embedded=bool(embedded) and all(embedded))
        if subtype == "/Type3":
            # Do not count every CharProc: only a subset is actually invoked.
            # This verifier deliberately does not implement PDF text shaping.
            self.issue("type3-glyph-content-not-inspected", where)

    def pattern_space(self, value: Any, resources: Any, where: str) -> bool:
        if str(value) == "/Pattern":
            return True
        if str(value) in ("/DeviceGray", "/DeviceRGB", "/DeviceCMYK"):
            return False
        obj = resolved(self.resource(resources, "/ColorSpace", value, where))
        return isinstance(obj, ArrayObject) and bool(obj) and str(obj[0]) == "/Pattern"

    def stream(self, value: Any, resources: Any, state: dict, where: str, depth: int = 0) -> None:
        if value is None:
            return
        if depth > MAX_DEPTH:
            self.issue("depth-limit", where)
            return
        key = object_key(value)
        if key in self.active:
            self.issue("recursive-content", where)
            return
        self.active.add(key)
        stack: list[dict] = []
        segments = curves = 0
        pending_clip: bytes | None = None
        current_point = False
        compatibility = 0
        try:
            parsed = ContentStream(value, self.reader)
            data = parsed.get_data()
            self.decoded_bytes += len(data)
            if self.decoded_bytes > MAX_BYTES:
                self.issue("decoded-byte-limit", where)
                return
            for operands, operator in parsed.operations:
                self.operations += 1
                if self.operations > MAX_OPERATIONS:
                    self.issue("operation-limit", where)
                    return
                self.operators[operator.decode("latin1")] += 1
                location = f"{where}:{self.operations}:{operator.decode('latin1')}"
                try:
                    if operator == b"q":
                        stack.append(copy(state))
                    elif operator == b"Q":
                        if stack:
                            state = stack.pop()
                        else:
                            self.issue("unbalanced-graphics-state", location)
                    elif operator == b"m":
                        if len(operands) != 2:
                            raise ValueError("m operand count")
                        for coordinate in operands:
                            number(coordinate)
                        current_point = True
                    elif operator in (b"l", b"c", b"v", b"y"):
                        expected = {b"l": 2, b"c": 6, b"v": 4, b"y": 4}[operator]
                        if not current_point or len(operands) != expected:
                            raise ValueError("path without current point or wrong operands")
                        for coordinate in operands:
                            number(coordinate)
                        segments += 1
                        curves += int(operator in (b"c", b"v", b"y"))
                    elif operator == b"re":
                        if len(operands) != 4:
                            raise ValueError("re operand count")
                        for coordinate in operands:
                            number(coordinate)
                        segments += 4
                        current_point = True
                    elif operator == b"h":
                        if not current_point:
                            raise ValueError("closepath without current point")
                    elif operator in (b"W", b"W*"):
                        pending_clip = operator
                    elif operator in PATH_PAINT or operator == b"n":
                        if operator in PATH_PAINT and segments:
                            self.metrics["painted_paths"] += 1
                            self.metrics["curves"] += curves
                            if operator in (b"f*", b"B*", b"b*"):
                                self.metrics["evenodd"] += 1
                            self.record("painted-path", location, value, curves=curves,
                                        segments=segments, paint=operator.decode("ascii"))
                            self.effects(state, resources, location, depth,
                                         fill=operator in FILL_PAINT, stroke=operator in STROKE_PAINT)
                        if pending_clip is not None:
                            if not segments:
                                self.issue("empty-clip", location)
                            else:
                                self.metrics["clips"] += 1
                                self.metrics["evenodd"] += int(pending_clip == b"W*")
                                self.record("clip", location, value, curves=curves,
                                            rule="evenodd" if pending_clip == b"W*" else "nonzero")
                        segments = curves = 0
                        current_point = False
                        pending_clip = None
                    elif operator == b"gs":
                        self.apply_gstate(state, self.resource(resources, "/ExtGState", operands[0], location), location)
                    elif operator == b"cm":
                        if len(operands) != 6:
                            raise ValueError("matrix operand count")
                        for coordinate in operands:
                            number(coordinate)
                    elif operator == b"Do":
                        ref = self.resource(resources, "/XObject", operands[0], location)
                        obj = resolved(ref)
                        subtype = str(obj.get("/Subtype")) if isinstance(obj, DictionaryObject) else ""
                        if subtype == "/Form":
                            self.form(ref, resources, copy(state), location + "/" + str(operands[0]), depth + 1)
                        elif subtype == "/Image":
                            self.image(ref, resources, state, location, depth + 1)
                        else:
                            self.issue("unsupported-xobject", location, subtype)
                    elif operator == b"sh":
                        self.shading(self.resource(resources, "/Shading", operands[0], location), location)
                        self.effects(state, resources, location, depth, patterns=False)
                    elif operator in (b"cs", b"CS"):
                        mode = "fill" if operator == b"cs" else "stroke"
                        state[mode + "_space"] = operands[0]
                        state[mode + "_pattern"] = None
                    elif operator in (b"scn", b"SCN", b"sc", b"SC"):
                        mode = "fill" if operator in (b"scn", b"sc") else "stroke"
                        if self.pattern_space(state[mode + "_space"], resources, location):
                            if not operands or not isinstance(operands[-1], NameObject):
                                raise ValueError("pattern colour lacks a pattern name")
                            state[mode + "_pattern"] = self.resource(resources, "/Pattern", operands[-1], location)
                    elif operator in (b"g", b"rg", b"k", b"G", b"RG", b"K"):
                        mode = "fill" if operator.islower() else "stroke"
                        state[mode + "_pattern"] = None
                        state[mode + "_space"] = {1: "/DeviceGray", 3: "/DeviceRGB", 4: "/DeviceCMYK"}[len(operands)]
                    elif operator == b"Tf":
                        state["font"] = self.resource(resources, "/Font", operands[0], location)
                    elif operator == b"Tr":
                        state["text_mode"] = int(operands[0])
                        if state["text_mode"] not in range(8):
                            raise ValueError("invalid text render mode")
                    elif operator in (b"Tj", b"TJ", b"'", b'"'):
                        strings = operands[0] if operator == b"TJ" else [operands[-1]]
                        if any(isinstance(item, (str, bytes)) and len(item) > 0 for item in strings):
                            self.metrics["text_shows"] += 1
                            self.font(state["font"], location)
                            mode = state["text_mode"]
                            if mode not in (3, 7):
                                self.metrics["painted_text"] += 1
                                self.effects(state, resources, location, depth,
                                             fill=mode in (0, 2, 4, 6), stroke=mode in (1, 2, 5, 6))
                    elif operator == b"INLINE IMAGE":
                        self.metrics["images"] += 1
                        self.metrics["inline_images"] += 1
                        self.record("inline-image", location, value)
                        self.effects(state, resources, location, depth, patterns=False)
                    elif operator == b"BDC":
                        if operands and str(operands[0]) == "/OC":
                            self.issue("optional-content-visibility", location)
                    elif operator == b"BX":
                        compatibility += 1
                    elif operator == b"EX":
                        compatibility -= 1
                        if compatibility < 0:
                            self.issue("unbalanced-compatibility", location)
                    elif operator not in KNOWN_IGNORED:
                        # Even an operator in BX/EX can carry unsupported drawing
                        # semantics; never silently certify it as absent.
                        self.issue("unsupported-operator", location, operator.decode("latin1"))
                except (KeyError, IndexError, TypeError, ValueError, OverflowError) as error:
                    self.issue("invalid-operation", location, str(error))
            if stack:
                self.issue("unbalanced-graphics-state", where, "unclosed q")
            if pending_clip is not None:
                self.issue("unterminated-clip", where)
        except Exception as error:  # Parser failures must not become green results.
            self.issue("content-not-inspected", where, f"{type(error).__name__}: {error}")
        finally:
            self.active.remove(key)

    def inspect(self, page: Any) -> dict:
        where = f"page[{self.index}]"
        self.stream(page.get("/Contents"), page.get("/Resources", DictionaryObject()), initial_state(), where)
        for ref in resolved(page.get("/Annots", [])):
            annotation = resolved(ref)
            if isinstance(annotation, DictionaryObject) and "/AP" in annotation:
                self.issue("annotation-appearance-not-inspected", where, object_ref(ref))
        boxes = {}
        for name in ("/MediaBox", "/CropBox", "/TrimBox", "/BleedBox"):
            if name in page:
                boxes[name[1:]] = [number(n) for n in page[name]]
        try:
            geometry = page_size(page)
        except (ValueError, TypeError, IndexError) as error:
            geometry = {"size_mm": None, "reason": str(error)}
        return {"page": self.index, "inspection": "incomplete" if self.issues else "complete",
                "metrics": dict(self.metrics), "shading_types": sorted(self.shading_types),
                "opacity_values": sorted(self.opacity_values),
                "blend_modes": sorted(self.blend_modes), "operators": dict(sorted(self.operators.items())),
                "boxes": boxes, "physical_page": geometry, "transparency_used": self.transparency_used,
                "evidence": self.evidence, "issues": self.issues}


def validate_manifest(manifest: Any) -> None:
    if not isinstance(manifest, dict) or not isinstance(manifest.get("cases"), list) or not manifest["cases"]:
        raise ValueError("manifest must contain a nonempty cases array")
    if "page_count" in manifest and (type(manifest["page_count"]) is not int or manifest["page_count"] < 1):
        raise ValueError("page_count must be a positive integer")
    if "page_size_mm" in manifest:
        size = manifest["page_size_mm"]
        if (not isinstance(size, list) or len(size) != 2
                or any(type(value) not in (int, float) or not math.isfinite(value) or value <= 0 for value in size)):
            raise ValueError("page_size_mm must contain two positive finite numbers")
    if "page_size_tolerance_mm" in manifest:
        tolerance = manifest["page_size_tolerance_mm"]
        if type(tolerance) not in (int, float) or not math.isfinite(tolerance) or tolerance < 0:
            raise ValueError("page_size_tolerance_mm must be a nonnegative finite number")
    ids = set()
    for case in manifest["cases"]:
        if not isinstance(case, dict) or not isinstance(case.get("id"), str) or not case["id"] or case["id"] in ids:
            raise ValueError("case id must be unique and nonempty")
        ids.add(case["id"])
        if type(case.get("page")) is not int or case["page"] < 1:
            raise ValueError(f"{case['id']}: page must be a positive, one-based integer")
        requirements = case.get("requirements")
        if not isinstance(requirements, dict) or not requirements:
            raise ValueError(f"{case['id']}: nonempty requirements are required")
        for name, value in requirements.items():
            if name == "shading_types":
                if not isinstance(value, list) or not value or any(type(n) is not int or n not in range(1, 8) for n in value):
                    raise ValueError(f"{case['id']}: shading_types must list types 1 through 7")
            elif name == "opacity_values":
                if (not isinstance(value, list) or not value
                        or any(type(n) not in (int, float) or not math.isfinite(n) or not 0 < n < 1 for n in value)):
                    raise ValueError(f"{case['id']}: opacity_values must list finite fractional alpha values (0 < alpha < 1)")
            elif name in METRICS or name == "paths":
                if not isinstance(value, dict) or not value or set(value) - {"min", "max"}:
                    raise ValueError(f"{case['id']}: {name} requires min and/or max")
                if any(type(n) is not int or n < 0 for n in value.values()):
                    raise ValueError(f"{case['id']}: {name} bounds must be nonnegative integers")
                if value.get("min", 0) > value.get("max", math.inf):
                    raise ValueError(f"{case['id']}: contradictory {name} bounds")
            else:
                raise ValueError(f"{case['id']}: unknown requirement {name}")


def combined_status(statuses: list[str]) -> str:
    return "fail" if "fail" in statuses else "unverified" if not statuses or "unverified" in statuses else "pass"


def evaluate_document_checks(manifest: dict | None, document: dict, pages: list[dict]) -> dict:
    checks: dict = {}
    manifest = manifest or {}
    count = document.get("page_count")
    effective = pdf_version(document.get("effective_pdf_version"))
    header_valid = pdf_version(document.get("pdf_header")) is not None
    catalog = document.get("catalog_pdf_version")
    version_verified = effective is not None and header_valid and (catalog is None or pdf_version(catalog) is not None)
    checks["pdf_version"] = {
        "status": "pass" if version_verified else "unverified",
        "header": document.get("pdf_header"), "catalog": catalog,
        "effective": document.get("effective_pdf_version"),
        "rule": "The effective PDF version is the greater of the file header and Catalog /Version.",
    }
    if "page_count" in manifest:
        checks["page_count"] = {"status": "unverified" if count is None else "pass" if count == manifest["page_count"] else "fail",
                                "expected": manifest["page_count"], "observed": count}
    if "page_size_mm" in manifest:
        expected = manifest["page_size_mm"]
        tolerance = manifest.get("page_size_tolerance_mm", 0.5)
        sizes = []
        for page in pages:
            geometry = page.get("physical_page", {})
            observed = geometry.get("size_mm")
            difference = [abs(actual - wanted) for actual, wanted in zip(observed, expected)] if observed else None
            sizes.append({"page": page["page"], "status": "unverified" if difference is None else
                          "pass" if max(difference) <= tolerance else "fail",
                          "observed": observed, "box": geometry.get("box"),
                          "absolute_error_mm": difference,
                          **({"reason": geometry["reason"]} if "reason" in geometry else {})})
        size_statuses = [item["status"] for item in sizes]
        if count is None or len(pages) != count:
            size_statuses.append("unverified")
        checks["page_size_mm"] = {"status": combined_status(size_statuses), "expected": expected,
                                  "tolerance_mm": tolerance,
                                  "basis": "Effective TrimBox; CropBox/MediaBox fallback; UserUnit and Rotate applied.",
                                  "pages": sizes}
    transparent_pages = [page["page"] for page in pages if page.get("transparency_used")]
    if transparent_pages:
        checks["transparency_minimum_version"] = {
            "status": "unverified" if not version_verified else "pass" if effective >= (1, 4) else "fail",
            "minimum": "1.4", "observed": document.get("effective_pdf_version"), "pages": transparent_pages,
            "scope": "Minimum format version for observed live transparency; not full PDF validation.",
        }
    if str(document.get("pdfx_version", "")).upper().startswith("PDF/X-4"):
        checks["pdfx4_minimum_version"] = {
            "status": "unverified" if not version_verified else "pass" if effective >= (1, 6) else "fail",
            "minimum": "1.6", "observed": document.get("effective_pdf_version"),
            "declaration": document["pdfx_version"],
            "scope": "Minimum format version for the Info PDF/X-4 declaration; not an ISO 15930 certificate.",
        }
    return checks


def evaluate_cases(manifest: dict, pages: list[dict], unavailable: str | None = None) -> list[dict]:
    results = []
    for case in manifest["cases"]:
        page = pages[case["page"] - 1] if case["page"] <= len(pages) else None
        checks = {}
        for feature, expected in case["requirements"].items():
            if page is None:
                checks[feature] = {"status": "unverified", "expected": expected, "observed": None,
                                   "reason": unavailable or "requested page is absent"}
                continue
            complete = page["inspection"] == "complete"
            if feature == "shading_types":
                observed = page[feature]
                satisfied = set(expected).issubset(observed)
                status = ("pass" if complete else "unverified") if satisfied else ("fail" if complete else "unverified")
            elif feature == "opacity_values":
                observed = page[feature]
                missing = any(not any(abs(wanted - actual) <= OPACITY_TOLERANCE for actual in observed) for wanted in expected)
                unexpected = any(not any(abs(actual - wanted) <= OPACITY_TOLERANCE for wanted in expected) for actual in observed)
                status = ("fail" if unexpected else "unverified" if not complete else "fail" if missing else "pass")
            else:
                observed = page["metrics"]["painted_paths" if feature == "paths" else feature]
                # Counts are lower bounds if traversal is incomplete. An exceeded
                # maximum is still an observed defect; a missing minimum is not.
                if observed > expected.get("max", math.inf):
                    status = "fail"
                elif not complete:
                    status = "unverified"
                elif observed < expected.get("min", 0):
                    status = "fail"
                else:
                    status = "pass"
            checks[feature] = {"status": status, "expected": expected, "observed": observed}
            if feature == "opacity_values":
                checks[feature].update(tolerance=OPACITY_TOLERANCE, comparison="exact-set-of-fractional-paint-alpha")
        results.append({"id": case["id"], "page": case["page"],
                        "status": combined_status([item["status"] for item in checks.values()]), "checks": checks})
    return results


def inspect_pdf(path: Path | str, manifest: dict | None = None) -> dict:
    path = Path(path)
    if manifest is not None:
        validate_manifest(manifest)
    report: dict = {"schema": SCHEMA, "scope": "structural-evidence-only", "status": "unverified",
                    "input": {"path": str(path)}, "tool": {"python": platform.python_version(), "pypdf": pypdf.__version__},
                    "limitations": LIMITATIONS, "pages": [], "issues": [], "cases": [], "document_checks": {}}
    reason = None
    try:
        size = path.stat().st_size
        if not 0 < size <= MAX_BYTES:
            raise ValueError(f"input size must be 1 through {MAX_BYTES} bytes")
        data = path.read_bytes()
        if not 0 < len(data) <= MAX_BYTES:
            raise ValueError(f"input size must be 1 through {MAX_BYTES} bytes")
        report["input"].update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
        # Parse exactly the bytes whose digest is reported, even if a renderer
        # replaces the input path while this diagnostic is running.
        reader = PdfReader(io.BytesIO(data), strict=True)
        if reader.is_encrypted:
            raise ValueError("encrypted input is not inspected")
        if not 0 < len(reader.pages) <= MAX_PAGES:
            raise ValueError(f"page count must be 1 through {MAX_PAGES}")
        root = resolved(reader.trailer["/Root"])
        catalog = str(root["/Version"]) if "/Version" in root else None
        versions = [value for value in (pdf_version(reader.pdf_header), pdf_version(catalog)) if value is not None]
        report["document"] = {"page_count": len(reader.pages), "pdf_header": reader.pdf_header,
                              "catalog_pdf_version": catalog,
                              "effective_pdf_version": version_text(max(versions)) if versions else None,
                              "producer": str((reader.metadata or {}).get("/Producer", "")),
                              "pdfx_version": str((reader.metadata or {}).get("/GTS_PDFXVersion", ""))}
        for index, page in enumerate(reader.pages, 1):
            report["pages"].append(PageInspector(reader, index).inspect(page))
        acroform = resolved(root.get("/AcroForm"))
        if isinstance(acroform, DictionaryObject) and "/XFA" in acroform:
            report["issues"].append({"code": "xfa-not-inspected", "detail": "XFA rendering is outside scope"})
    except Exception as error:
        reason = f"{type(error).__name__}: {error}"
        report["issues"].append({"code": "input-not-inspected", "detail": reason})
    if manifest is not None:
        report["cases"] = evaluate_cases(manifest, report["pages"], reason)
        statuses = [case["status"] for case in report["cases"]]
    else:
        # Inventory by itself has no fidelity requirements to pass.
        statuses = ["unverified"]
        report["issues"].append({"code": "no-manifest", "detail": "inventory only; no fidelity claim"})
    if report["issues"] or any(page["issues"] for page in report["pages"]):
        statuses.append("unverified")
    report["document_checks"] = evaluate_document_checks(manifest, report.get("document", {}), report["pages"])
    report["document_status"] = combined_status([check["status"] for check in report["document_checks"].values()])
    statuses.append(report["document_status"])
    report["status"] = combined_status(statuses)
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--output", type=Path, help="write JSON here; default is stdout")
    parser.add_argument("--require-verified", action="store_true", help="exit 2 for any unverified result")
    args = parser.parse_args(argv)
    if args.output:
        for source in (args.pdf, args.manifest):
            if source is not None and (args.output.resolve() == source.resolve()
                                       or (args.output.exists() and source.exists() and args.output.samefile(source))):
                parser.error("report must not overwrite the PDF or manifest")
    try:
        manifest = json.loads(args.manifest.read_text(encoding="utf-8")) if args.manifest else None
        report = inspect_pdf(args.pdf, manifest)
        payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
        if args.output:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(payload, encoding="utf-8")
        else:
            sys.stdout.write(payload)
    except (OSError, ValueError) as error:
        parser.error(str(error))
    return 1 if report["status"] == "fail" else 2 if args.require_verified and report["status"] == "unverified" else 0


if __name__ == "__main__":
    raise SystemExit(main())
