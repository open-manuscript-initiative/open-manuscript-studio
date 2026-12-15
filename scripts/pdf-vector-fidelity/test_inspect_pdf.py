#!/usr/bin/env python3
"""Synthetic positive/negative controls for the structural inspector itself.

These are not Studio renderer acceptance results. The reference-manuscript
exports are tested separately, using the same public inspector entry point.
"""

from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from pypdf import PdfWriter
from pypdf.generic import (
    ArrayObject, BooleanObject, DecodedStreamObject, DictionaryObject,
    FloatObject, NameObject, NumberObject, TextStringObject,
)


SCRIPT = Path(__file__).with_name("inspect_pdf.py")
SPEC = importlib.util.spec_from_file_location("inspect_pdf", SCRIPT)
inspector = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(inspector)

CURVE = b"10 10 m 20 80 80 80 90 10 c 10 10 l f"
RECT = b"10 10 40 40 re f"


def pdf(value):
    if isinstance(value, bool):
        return BooleanObject(value)
    if isinstance(value, int):
        return NumberObject(value)
    if isinstance(value, float):
        return FloatObject(value)
    if isinstance(value, str):
        return NameObject(value) if value.startswith("/") else TextStringObject(value)
    if isinstance(value, list):
        return ArrayObject([pdf(item) for item in value])
    if isinstance(value, dict):
        return DictionaryObject({NameObject(key): pdf(item) for key, item in value.items()})
    return value


def dictionary(**values):
    return pdf({"/" + key: value for key, value in values.items()})


def stream(writer, content, *, compressed=False, **entries):
    value = DecodedStreamObject()
    value.set_data(content)
    value.update(dictionary(**entries))
    if compressed:
        value = value.flate_encode()
    return writer._add_object(value)


def form(writer, content, resources=None, *, transparency=False, compressed=False):
    entries = {"Type": "/XObject", "Subtype": "/Form", "BBox": [0, 0, 200, 200],
               "Resources": resources if resources is not None else dictionary()}
    if transparency:
        entries["Group"] = dictionary(S="/Transparency", CS="/DeviceRGB")
    return stream(writer, content, compressed=compressed, **entries)


def raster(writer, **entries):
    return stream(writer, b"\x80\x20\xff", Type="/XObject", Subtype="/Image",
                  Width=1, Height=1, ColorSpace="/DeviceRGB", BitsPerComponent=8, **entries)


def shading(kind=2):
    return dictionary(ShadingType=kind, ColorSpace="/DeviceRGB",
                      Coords=[0, 0, 200, 0] if kind == 2 else [100, 100, 0, 100, 100, 100],
                      Function=dictionary(FunctionType=2, Domain=[0, 1], C0=[1, 0, 0], C1=[0, 0, 1], N=1),
                      Extend=[True, True])


class InspectorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.counter = 0

    def fixture(self, content=CURVE, resources=None, *, compressed=False, size=(200, 200),
                page_entries=None, extra_pages=0, header="1.7", catalog_version=None, metadata=None):
        self.counter += 1
        path = self.directory / f"fixture-{self.counter}.pdf"
        writer = PdfWriter()
        writer.pdf_header = "%PDF-" + header
        if catalog_version:
            writer.root_object[NameObject("/Version")] = NameObject("/" + catalog_version)
        if metadata:
            writer.add_metadata(metadata)
        page = writer.add_blank_page(width=size[0], height=size[1])
        if page_entries:
            page.update(pdf(page_entries))
        resources = resources(writer) if callable(resources) else resources
        page[NameObject("/Resources")] = resources if resources is not None else dictionary()
        page[NameObject("/Contents")] = stream(writer, content, compressed=compressed)
        for _ in range(extra_pages):
            writer.add_blank_page(width=size[0], height=size[1])
        writer.write(path)
        return path

    def check(self, path, status="pass", page=1, document=None, **requirements):
        before = path.read_bytes() if path.exists() else None
        manifest = {"cases": [{"id": "control", "page": page, "requirements": requirements}]}
        manifest.update(document or {})
        result = inspector.inspect_pdf(path, manifest)
        self.assertEqual(result["status"], status, json.dumps(result, indent=2))
        if before is not None:
            self.assertEqual(path.read_bytes(), before, "inspector mutated its input")
        return result

    def test_painted_curves_and_empty_font_resources(self):
        font = dictionary(Type="/Font", Subtype="/Type1", BaseFont="/Helvetica")
        result = self.check(self.fixture(resources=dictionary(Font=dictionary(Unused=font))),
                            painted_paths={"min": 1}, curves={"min": 1}, images={"max": 0}, text_shows={"max": 0})
        self.assertEqual(result["pages"][0]["metrics"]["curves"], 1)
        self.assertFalse(any(item["kind"] == "text-font" for item in result["pages"][0]["evidence"]))

    def test_discarded_curves_do_not_count(self):
        self.check(self.fixture(b"10 10 m 20 80 80 80 90 10 c n"), "fail", curves={"min": 1})

    def test_moveto_only_is_not_a_painted_path(self):
        self.check(self.fixture(b"10 10 m f"), "fail", painted_paths={"min": 1})

    def test_compressed_content_is_parsed(self):
        self.check(self.fixture(compressed=True), curves={"min": 1}, painted_paths={"min": 1})

    def test_unused_resources_do_not_satisfy_features(self):
        def resources(writer):
            mask = form(writer, RECT, transparency=True)
            state = dictionary(ca=0.5, SMask=dictionary(S="/Luminosity", G=mask))
            return dictionary(XObject=dictionary(Unused=raster(writer)),
                              Shading=dictionary(Unused=shading()), ExtGState=dictionary(Unused=state))
        result = self.check(self.fixture(resources=resources), images={"max": 0}, opacity={"max": 0},
                            soft_masks={"max": 0}, shadings={"max": 0})
        self.assertEqual(result["pages"][0]["shading_types"], [])

    def test_nested_form_contents_are_executed(self):
        def resources(writer):
            inner = form(writer, CURVE, compressed=True)
            outer = form(writer, b"/Inner Do", dictionary(XObject=dictionary(Inner=inner)))
            return dictionary(XObject=dictionary(Outer=outer))
        self.check(self.fixture(b"/Outer Do", resources), painted_paths={"min": 1}, curves={"min": 1},
                   form_invocations={"min": 2}, images={"max": 0})

    def test_repeated_form_is_not_mistaken_for_a_cycle(self):
        self.check(self.fixture(b"/F Do /F Do", lambda writer: dictionary(XObject=dictionary(F=form(writer, CURVE)))),
                   painted_paths={"min": 2}, form_invocations={"min": 2})

    def test_raster_inside_nested_form_fails_vector_requirement(self):
        def resources(writer):
            child = form(writer, b"/Im Do", dictionary(XObject=dictionary(Im=raster(writer))))
            return dictionary(XObject=dictionary(F=child))
        self.check(self.fixture(b"/F Do", resources), "fail", images={"max": 0})

    def test_recursive_form_cannot_be_green(self):
        def resources(writer):
            ref = form(writer, b"/Self Do")
            ref.get_object()[NameObject("/Resources")] = dictionary(XObject=dictionary(Self=ref))
            return dictionary(XObject=dictionary(F=ref))
        self.check(self.fixture(b"/F Do", resources), "unverified", images={"max": 0})

    def test_evenodd_clip_and_paint_are_counted(self):
        self.check(self.fixture(b"0 0 100 100 re 20 20 60 60 re W* n 0 0 100 100 re f*"),
                   clips={"min": 1}, evenodd={"min": 2}, painted_paths={"min": 1})

    def test_clip_only_is_not_painted_geometry(self):
        result = self.check(self.fixture(b"10 10 m 20 80 80 80 90 10 c W n"), "fail", curves={"min": 1})
        self.assertEqual(result["pages"][0]["metrics"]["clips"], 1)

    def test_unterminated_clip_is_unverified(self):
        self.check(self.fixture(b"0 0 10 10 re W"), "unverified", clips={"min": 1})

    def test_alpha_is_counted_only_when_used_for_paint(self):
        resources = dictionary(ExtGState=dictionary(A=dictionary(ca=0.5)))
        self.check(self.fixture(b"/A gs", resources), opacity={"max": 0})
        self.check(self.fixture(b"/A gs " + RECT, resources), opacity={"min": 1})

    def test_numeric_painted_opacity_matches_with_explicit_tolerance(self):
        for alpha, status in ((0.5, "pass"), (0.5000005, "pass"), (0.500002, "fail"), (0.9, "fail")):
            with self.subTest(alpha=alpha):
                resources = dictionary(ExtGState=dictionary(A=dictionary(ca=alpha)))
                report = self.check(self.fixture(b"/A gs " + RECT, resources), status, opacity_values=[0.5])
                self.assertEqual(report["pages"][0]["opacity_values"], [alpha])
                self.assertEqual(report["cases"][0]["checks"]["opacity_values"]["tolerance"], 1e-6)

    def test_unused_opacity_value_cannot_satisfy_numeric_requirement(self):
        resources = dictionary(ExtGState=dictionary(A=dictionary(ca=0.5)))
        self.check(self.fixture(b"/A gs", resources), "fail", opacity_values=[0.5])
        self.check(self.fixture(b"q /A gs Q " + RECT, resources), "fail", opacity_values=[0.5])

    def test_extra_wrong_opacity_value_is_not_hidden_by_correct_value(self):
        resources = dictionary(ExtGState=dictionary(A=dictionary(ca=0.5), B=dictionary(ca=0.9)))
        report = self.check(self.fixture(b"/A gs " + RECT + b" /B gs " + RECT, resources), "fail", opacity_values=[0.5])
        self.assertEqual(report["pages"][0]["opacity_values"], [0.5, 0.9])

    def test_q_Q_restores_alpha(self):
        resources = dictionary(ExtGState=dictionary(A=dictionary(ca=0.5)))
        self.check(self.fixture(b"q /A gs " + RECT + b" Q " + RECT, resources), opacity={"min": 1, "max": 1})

    def test_stroke_alpha_does_not_apply_to_fill(self):
        resources = dictionary(ExtGState=dictionary(A=dictionary(CA=0.5)))
        self.check(self.fixture(b"/A gs " + RECT, resources), opacity={"max": 0})
        self.check(self.fixture(b"/A gs 0 0 m 100 100 l S", resources), opacity={"min": 1})

    def test_invisible_alpha_is_not_an_opacity_positive_control(self):
        resources = dictionary(ExtGState=dictionary(A=dictionary(ca=0)))
        self.check(self.fixture(b"/A gs " + RECT, resources), "fail", opacity={"min": 1})

    def test_soft_mask_group_and_vector_contents(self):
        def resources(writer):
            mask = form(writer, CURVE, transparency=True)
            return dictionary(ExtGState=dictionary(A=dictionary(SMask=dictionary(S="/Alpha", G=mask))))
        self.check(self.fixture(b"/A gs " + RECT, resources), soft_masks={"min": 1},
                   transparency_groups={"min": 1}, curves={"min": 1}, images={"max": 0})

    def test_selected_but_unused_soft_mask_is_not_counted(self):
        def resources(writer):
            mask = form(writer, CURVE, transparency=True)
            return dictionary(ExtGState=dictionary(A=dictionary(SMask=dictionary(S="/Alpha", G=mask))))
        self.check(self.fixture(b"/A gs", resources), soft_masks={"max": 0}, painted_paths={"max": 0})

    def test_raster_soft_mask_is_not_misreported_as_fully_vector(self):
        def resources(writer):
            mask = form(writer, b"/Im Do", dictionary(XObject=dictionary(Im=raster(writer))), transparency=True)
            return dictionary(ExtGState=dictionary(A=dictionary(SMask=dictionary(S="/Luminosity", G=mask))))
        self.check(self.fixture(b"/A gs " + CURVE, resources), "fail", images={"max": 0})

    def test_image_own_soft_mask_is_inspected(self):
        def resources(writer):
            image = raster(writer, SMask=raster(writer))
            return dictionary(XObject=dictionary(Im=image))
        self.check(self.fixture(b"/Im Do", resources), images={"min": 2}, image_masks={"min": 1}, soft_masks={"min": 1})

    def test_inline_image_is_counted(self):
        # Debian's pypdf 5.4 requires whitespace after EI; 6.21 also accepts EOF.
        image = b"BI /W 1 /H 1 /BPC 8 /CS /RGB ID \x00\x80\xff EI\n"
        self.check(self.fixture(image), "fail", images={"max": 0})
        self.check(self.fixture(image), inline_images={"min": 1})

    def test_direct_shading_and_shading_pattern(self):
        resources = dictionary(Shading=dictionary(A=shading(2)),
                               Pattern=dictionary(P=dictionary(PatternType=2, Shading=shading(3))))
        self.check(self.fixture(b"/A sh /Pattern cs /P scn " + RECT, resources),
                   shadings={"min": 2}, shading_types=[2, 3])

    def test_unused_or_overwritten_pattern_is_not_counted(self):
        resources = dictionary(Pattern=dictionary(P=dictionary(PatternType=2, Shading=shading())))
        self.check(self.fixture(b"/Pattern cs /P scn", resources), shadings={"max": 0})
        self.check(self.fixture(b"/Pattern cs /P scn 0 g " + RECT, resources), shadings={"max": 0})

    def test_tiling_pattern_content_is_inspected(self):
        def resources(writer):
            pattern = stream(writer, b"/Im Do", PatternType=1, PaintType=1, TilingType=1,
                             BBox=[0, 0, 10, 10], XStep=10, YStep=10,
                             Resources=dictionary(XObject=dictionary(Im=raster(writer))))
            return dictionary(Pattern=dictionary(P=pattern))
        self.check(self.fixture(b"/Pattern cs /P scn " + RECT, resources), "fail", images={"max": 0})

    def test_transparency_group_composite_preserves_opacity_evidence(self):
        def resources(writer):
            group = form(writer, CURVE, transparency=True)
            return dictionary(XObject=dictionary(F=group), ExtGState=dictionary(A=dictionary(ca=0.5)))
        self.check(self.fixture(b"/A gs /F Do", resources), opacity={"min": 1}, transparency_groups={"min": 1})

    def test_text_show_cannot_be_mistaken_for_outlined_letters(self):
        resources = dictionary(Font=dictionary(F=dictionary(Type="/Font", Subtype="/Type1", BaseFont="/Helvetica")))
        self.check(self.fixture(b"BT /F 12 Tf (OAO) Tj ET", resources), "fail", text_shows={"max": 0})
        self.check(self.fixture(b"BT /F 12 Tf (m c f) Tj ET", resources), "fail", curves={"min": 1})

    def test_empty_text_and_unused_font_do_not_fail_outline_requirement(self):
        resources = dictionary(Font=dictionary(F=dictionary(Type="/Font", Subtype="/Type1", BaseFont="/Helvetica")))
        self.check(self.fixture(b"BT /F 12 Tf () Tj [10 -20] TJ ET " + CURVE, resources),
                   text_shows={"max": 0}, curves={"min": 1})

    def test_invisible_text_still_does_not_prove_outlining(self):
        resources = dictionary(Font=dictionary(F=dictionary(Type="/Font", Subtype="/Type1", BaseFont="/Helvetica")))
        self.check(self.fixture(b"BT /F 12 Tf 3 Tr (OAO) Tj ET " + CURVE, resources), "fail", text_shows={"max": 0})

    def test_unknown_operator_or_missing_resource_is_not_green(self):
        for content in (b"nonsense", b"/Missing Do", b"BX custompaint EX", b"Q",
                        b"(invalid) 0 m 1 1 l f", b"1 0 0 1 cm"):
            with self.subTest(content=content):
                self.check(self.fixture(content), "unverified", images={"max": 0})

    def test_positive_violation_stays_failed_if_other_objects_are_unverified(self):
        resources = lambda writer: dictionary(XObject=dictionary(Im=raster(writer)))
        self.check(self.fixture(b"/Im Do /Missing Do", resources), "fail", images={"max": 0})

    def test_missing_page_and_missing_input_are_unverified(self):
        self.check(self.fixture(), "unverified", page=2, images={"max": 0})
        self.check(self.directory / "absent.pdf", "unverified", images={"max": 0})

    def test_extra_blank_page_fails_declared_page_count(self):
        result = self.check(self.fixture(extra_pages=1), "fail", document={"page_count": 1}, curves={"min": 1})
        self.assertEqual(result["cases"][0]["status"], "pass")
        self.assertEqual(result["document_checks"]["page_count"], {"status": "fail", "expected": 1, "observed": 2})

    def test_missing_page_fails_declared_page_count(self):
        result = self.check(self.fixture(), "fail", document={"page_count": 2}, curves={"min": 1})
        self.assertEqual(result["document_checks"]["page_count"]["status"], "fail")

    def test_declared_page_size_uses_tolerance_and_rejects_wrong_paper(self):
        path = self.fixture()
        mm = 200 * 25.4 / 72
        self.check(path, document={"page_size_mm": [mm + 0.1, mm - 0.1]}, curves={"min": 1})
        result = self.check(path, "fail", document={"page_size_mm": [210, 297]}, curves={"min": 1})
        self.assertEqual(result["document_checks"]["page_size_mm"]["status"], "fail")
        self.check(path, "fail", document={"page_size_mm": [mm + 0.1, mm], "page_size_tolerance_mm": 0.01},
                   curves={"min": 1})

    def test_page_size_uses_trimbox_with_bleed_and_rotated_user_units(self):
        path = self.fixture(size=(220, 320), page_entries={"/TrimBox": [10, 10, 210, 310],
                                                        "/UserUnit": 2, "/Rotate": 90})
        result = self.check(path, document={"page_size_mm": [600 * 25.4 / 72, 400 * 25.4 / 72]}, curves={"min": 1})
        self.assertEqual(result["document_checks"]["page_size_mm"]["pages"][0]["box"], "TrimBox")

    def test_invalid_page_geometry_is_unverified(self):
        self.check(self.fixture(page_entries={"/UserUnit": 0}), "unverified",
                   document={"page_size_mm": [70, 70]}, curves={"min": 1})

    def test_live_transparency_requires_pdf_1_4(self):
        resources = dictionary(ExtGState=dictionary(A=dictionary(ca=0.5)))
        broken = self.check(self.fixture(b"/A gs " + RECT, resources, header="1.3"), "fail", opacity={"min": 1})
        self.assertEqual(broken["document_checks"]["transparency_minimum_version"]["status"], "fail")
        self.check(self.fixture(b"/A gs " + RECT, resources, header="1.4"), opacity={"min": 1})

    def test_catalog_version_can_raise_but_not_lower_effective_version(self):
        resources = dictionary(ExtGState=dictionary(A=dictionary(ca=0.5)))
        upgraded = self.check(self.fixture(b"/A gs " + RECT, resources, header="1.3", catalog_version="1.6"),
                              opacity={"min": 1})
        self.assertEqual(upgraded["document"]["effective_pdf_version"], "1.6")
        lower_catalog = self.check(self.fixture(header="1.7", catalog_version="1.4"), curves={"min": 1})
        self.assertEqual(lower_catalog["document"]["effective_pdf_version"], "1.7")

    def test_pdfx4_declaration_requires_minimum_version_even_without_transparency(self):
        metadata = {"/GTS_PDFXVersion": "PDF/X-4"}
        broken = self.check(self.fixture(header="1.4", metadata=metadata), "fail", curves={"min": 1})
        self.assertEqual(broken["document_checks"]["pdfx4_minimum_version"]["status"], "fail")
        self.check(self.fixture(header="1.3", catalog_version="1.6", metadata=metadata), curves={"min": 1})

    def test_zero_alpha_still_requires_transparency_capable_pdf_version(self):
        resources = dictionary(ExtGState=dictionary(A=dictionary(ca=0)))
        self.check(self.fixture(b"/A gs " + RECT, resources, header="1.3"), "fail", opacity={"max": 0})

    def test_invalid_catalog_version_is_not_silently_certified(self):
        self.check(self.fixture(catalog_version="unknown"), "unverified", curves={"min": 1})

    def test_malformed_pdf_is_unverified(self):
        path = self.directory / "broken.pdf"
        path.write_bytes(b"%PDF-1.7\nthis is not a PDF")
        self.check(path, "unverified", images={"max": 0})

    def test_inventory_without_manifest_cannot_claim_fidelity(self):
        self.assertEqual(inspector.inspect_pdf(self.fixture())["status"], "unverified")

    def test_manifest_validation_rejects_misspelled_and_inconsistent_requirements(self):
        for requirements in ({"curvez": {"min": 1}}, {"curves": {"min": 2, "max": 1}},
                             {"images": {"max": -1}}, {"shading_types": [99]}, {"curves": {}},
                             {"opacity_values": []}, {"opacity_values": [0]}, {"opacity_values": [1]},
                             {"opacity_values": [float("nan")]}, {}):
            with self.subTest(requirements=requirements):
                with self.assertRaises(ValueError):
                    inspector.validate_manifest({"cases": [{"id": "a", "page": 1, "requirements": requirements}]})

    def test_invalid_document_requirements_are_rejected(self):
        case = {"id": "a", "page": 1, "requirements": {"images": {"max": 0}}}
        for document in ({"page_count": 0}, {"page_count": True}, {"page_size_mm": [210]},
                         {"page_size_mm": [True, 297]}, {"page_size_mm": [210, -1]},
                         {"page_size_tolerance_mm": -0.1}):
            with self.subTest(document=document):
                with self.assertRaises(ValueError):
                    inspector.validate_manifest({"cases": [case], **document})

    def cli(self, path, manifest, *arguments):
        manifest_path = self.directory / "manifest.json"
        manifest_path.write_text(json.dumps({"cases": [{"id": "cli", "page": 1, "requirements": manifest}]}))
        return subprocess.run([sys.executable, str(SCRIPT), str(path), "--manifest", str(manifest_path), *arguments],
                              capture_output=True, text=True, timeout=30)

    def test_cli_fails_regressions_and_requires_explicit_verified_results(self):
        path = self.fixture()
        good = self.cli(path, {"curves": {"min": 1}}, "--require-verified")
        self.assertEqual(good.returncode, 0, good.stderr)
        self.assertEqual(json.loads(good.stdout)["status"], "pass")
        bad = self.cli(path, {"curves": {"min": 2}}, "--require-verified")
        self.assertEqual(bad.returncode, 1, bad.stderr)
        missing = self.cli(self.directory / "absent.pdf", {"curves": {"min": 1}}, "--require-verified")
        self.assertEqual(missing.returncode, 2, missing.stderr)
        self.assertEqual(json.loads(missing.stdout)["status"], "unverified")
        allowed = self.cli(self.directory / "absent.pdf", {"curves": {"min": 1}})
        self.assertEqual(allowed.returncode, 0, allowed.stderr)
        self.assertEqual(json.loads(allowed.stdout)["status"], "unverified")

    def test_report_cannot_overwrite_input_pdf(self):
        path = self.fixture()
        before = path.read_bytes()
        result = self.cli(path, {"curves": {"min": 1}}, "--output", str(path))
        self.assertEqual(result.returncode, 2)
        self.assertEqual(path.read_bytes(), before)

    def test_report_cannot_overwrite_input_through_symlink(self):
        path = self.fixture()
        before = path.read_bytes()
        linked = self.directory / "report-link.json"
        linked.symlink_to(path)
        result = self.cli(path, {"curves": {"min": 1}}, "--output", str(linked))
        self.assertEqual(result.returncode, 2)
        self.assertEqual(path.read_bytes(), before)

    def test_report_cannot_overwrite_input_through_hardlink(self):
        path = self.fixture()
        before = path.read_bytes()
        linked = self.directory / "report-hardlink.json"
        os.link(path, linked)
        result = self.cli(path, {"curves": {"min": 1}}, "--output", str(linked))
        self.assertEqual(result.returncode, 2)
        self.assertEqual(path.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
