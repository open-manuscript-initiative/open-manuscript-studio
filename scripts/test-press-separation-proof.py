#!/usr/bin/env python3
"""Synthetic proof evidence; no manuscript or live worker is contacted."""
import importlib.util
import base64
import json
import io
import zlib
import pathlib
import tempfile
import unittest

import pikepdf
from PIL import Image, ImageCms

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
            self.assertEqual(report["paintTrace"]["status"], "scanned")
            self.assertEqual(report["paintTrace"]["activePaints"], 1)
            self.assertEqual(report["paintTrace"]["inactivePaints"], 2)
            self.assertEqual(report["paintTrace"]["applications"], 2)
            self.assertEqual(report["paintTrace"]["records"][0]["path"], [8])
            self.assertEqual(report["paintTrace"]["records"][0]["fillHull"], [0, 0, 0.5, 1])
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

    def test_trace_distinguishes_unused_states_and_inherited_form_graphics_state(self):
        with tempfile.TemporaryDirectory() as root:
            path = pathlib.Path(root) / "trace.pdf"
            with pikepdf.Pdf.new() as pdf:
                page = pdf.add_blank_page(page_size=(144, 144))
                form = pdf.make_stream(b"0 0 10 10 re f")
                form["/Type"] = pikepdf.Name("/XObject")
                form["/Subtype"] = pikepdf.Name("/Form")
                form["/BBox"] = pikepdf.Array([0, 0, 10, 10])
                form["/Resources"] = pikepdf.Dictionary()
                page.obj["/Resources"] = pikepdf.Dictionary({
                    "/ExtGState": pikepdf.Dictionary({
                        "/On": pikepdf.Dictionary({"/OP": True, "/OPM": 1}),
                        "/StrokeOnly": pikepdf.Dictionary({"/OP": True, "/op": False}),
                        "/Unused": pikepdf.Dictionary({"/op": True}),
                    }),
                    "/XObject": pikepdf.Dictionary({"/Fm": form}),
                })
                page.obj["/Contents"] = pdf.make_stream(
                    b"q /On gs /Fm Do Q /Fm Do "
                    b"q /StrokeOnly gs 0 0 10 10 re B Q "
                    b"BT 3 Tr (invisible) Tj ET"
                )
                pdf.save(path)
            trace = proof.trace_overprint_paint(path, 1)
            self.assertEqual(trace["applications"], 2)
            self.assertEqual(trace["activePaints"], 2)
            self.assertEqual(trace["inactivePaints"], 1)
            self.assertEqual(trace["records"][0]["path"], [3, 2])
            self.assertTrue(trace["records"][0]["fillOverprint"])
            self.assertEqual(trace["records"][0]["mode"], 1)
            self.assertTrue(trace["records"][1]["strokeOverprint"])
            self.assertFalse(trace["records"][1]["fillOverprint"])
            self.assertEqual(trace["records"][1]["mode"], 0)
            with pikepdf.Pdf.open(path, allow_overwriting_input=True) as pdf:
                pdf.pages[0].obj["/Contents"] = pdf.make_stream(b"Q")
                pdf.save(path)
            self.assertEqual(proof.optional_overprint_trace(path, 1), {"status": "unavailable"})

    def test_vector_fill_hull_tracks_page_and_form_transforms_without_claiming_strokes(self):
        with tempfile.TemporaryDirectory() as root:
            path = pathlib.Path(root) / "geometry.pdf"
            with pikepdf.Pdf.new() as pdf:
                page = pdf.add_blank_page(page_size=(144, 144))
                form = pdf.make_stream(b"0 0 12 12 re f")
                form["/Type"] = pikepdf.Name("/XObject")
                form["/Subtype"] = pikepdf.Name("/Form")
                form["/BBox"] = pikepdf.Array([0, 0, 12, 12])
                form["/Matrix"] = pikepdf.Array([1, 0, 0, 1, 12, 12])
                form["/Resources"] = pikepdf.Dictionary()
                page.obj["/Resources"] = pikepdf.Dictionary({
                    "/ExtGState": pikepdf.Dictionary({"/On": pikepdf.Dictionary({"/OP": True})}),
                    "/XObject": pikepdf.Dictionary({"/Fm": form}),
                })
                page.obj["/Contents"] = pdf.make_stream(
                    b"/On gs q 2 0 0 2 24 24 cm /Fm Do Q "
                    b"0 0 12 12 re f 24 24 12 12 re S "
                    b"0 0 m 12 24 24 24 36 0 c f "
                    b"-5 0 10 10 re f"
                )
                pdf.save(path)
            trace = proof.trace_overprint_paint(path, 1)
            records = trace["records"]
            self.assertEqual(len(records), 5)
            self.assertEqual(records[0]["path"], [4, 2])
            self.assertEqual(records[0]["fillHull"], [48/144, 1-72/144, 72/144, 1-48/144])
            self.assertEqual(records[1]["fillHull"], [0, 1-12/144, 12/144, 1])
            self.assertNotIn("fillHull", records[2])
            self.assertEqual(records[3]["fillHull"], [0, 1-24/144, 36/144, 1])
            self.assertNotIn("fillHull", records[4])
            with pikepdf.Pdf.open(path, allow_overwriting_input=True) as pdf:
                pdf.pages[0].obj["/Rotate"] = 90
                pdf.save(path)
            rotated = proof.trace_overprint_paint(path, 1)
            self.assertEqual(rotated["activePaints"], 5)
            self.assertTrue(all("fillHull" not in entry for entry in rotated["records"]))

    def test_littlecms_source_gamut_flags_and_hash_binding(self):
        icc = PROFILE.read_bytes()
        colors = [(65535,0,0), (0,65535,0), (0,0,65535), (32768,32768,32768), (65535,65535,65535)]
        flags, version = proof.gamut_flags(colors, icc)
        self.assertEqual(flags, [True, True, True, False, False])
        self.assertGreaterEqual(version, 2000)
        self.assertEqual(proof.gamut_flags([], icc)[0], [])
        with self.assertRaises(ValueError):
            proof.gamut_flags([(65536,0,0)], icc)
        with tempfile.TemporaryDirectory() as root:
            directory = pathlib.Path(root)
            source = directory / "input.pdf"
            specimen(source, icc)
            original = proof.sha(source.read_bytes())
            (directory / "output.icc").write_bytes(icc)
            mapping = {"sourceGamutPalette": [{"rgb16": list(rgb), "declarations": i+1}
                                               for i, rgb in enumerate(colors)],
                       "sourceGamutSkipped": 2}
            (directory / "mapping.json").write_text(json.dumps(mapping))
            out = directory / "gamut.json"
            with self.assertRaises(ValueError):
                proof.run_source_gamut(source, out, "0"*64, proof.sha(icc))
            with self.assertRaises(ValueError):
                proof.run_source_gamut(source, out, original, "0"*64)
            self.assertFalse(out.exists())
            report = proof.run_source_gamut(source, out, original, proof.sha(icc))
            self.assertEqual(report["status"], "scanned")
            self.assertEqual([entry["alarm"] for entry in report["colors"]], flags)
            self.assertEqual(report["skippedRgbDeclarations"], 2)
            self.assertEqual(proof.sha(source.read_bytes()), original)
            self.assertEqual(json.loads(out.read_text()), report)
            with self.assertRaises(FileExistsError):
                proof.run_source_gamut(source, out, original, proof.sha(icc))
            mapping["sourceGamutPalette"].append(mapping["sourceGamutPalette"][0])
            (directory / "mapping.json").write_text(json.dumps(mapping))
            with self.assertRaises(ValueError):
                proof.run_source_gamut(source, directory / "bad.json", original, proof.sha(icc))

    def test_source_image_gamut_uses_original_samples_and_embedded_rgb_profile(self):
        icc = PROFILE.read_bytes()
        srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        samples = bytes([255,0,0, 0,255,0, 0,0,255, 128,128,128])
        with tempfile.TemporaryDirectory() as root:
            path = pathlib.Path(root) / "images.pdf"
            with pikepdf.Pdf.new() as pdf:
                page = pdf.add_blank_page(page_size=(144,144))
                profile = pdf.make_stream(srgb)
                profile["/N"] = 3
                def image(data, space, filter_name=None):
                    stream = pdf.make_stream(data)
                    stream["/Type"] = pikepdf.Name("/XObject")
                    stream["/Subtype"] = pikepdf.Name("/Image")
                    stream["/Width"] = 4
                    stream["/Height"] = 1
                    stream["/BitsPerComponent"] = 8
                    stream["/ColorSpace"] = space
                    if filter_name:
                        stream["/Filter"] = pikepdf.Name(filter_name)
                    return stream
                rgb = pikepdf.Name("/DeviceRGB")
                raw = image(samples, rgb)
                embedded = image(zlib.compress(samples), pikepdf.Array([pikepdf.Name("/ICCBased"),profile]), "/FlateDecode")
                masked = image(samples, rgb)
                masked["/Mask"] = pikepdf.Array([0,0,0,0,0,0])
                bad = image(zlib.compress(samples*1000), rgb, "/FlateDecode")
                jpeg_bytes = io.BytesIO()
                Image.frombytes("RGB",(4,1),samples).save(jpeg_bytes,format="JPEG",quality=100,subsampling=0)
                jpeg = image(jpeg_bytes.getvalue(),rgb,"/DCTDecode")
                page.obj["/Resources"] = pikepdf.Dictionary({"/XObject":pikepdf.Dictionary({
                    "/A":raw,"/B":embedded,"/C":masked,"/D":bad,"/E":jpeg
                })})
                pdf.save(path, compress_streams=False)
            result=proof.scan_source_image_gamut(path,icc)
            self.assertEqual(result["status"],"sampled")
            self.assertEqual(result["examinedReferences"],5)
            self.assertEqual(result["skippedReferences"],2)
            self.assertFalse(result["truncated"])
            self.assertEqual(len(result["records"]),3)
            assumed, embedded, jpeg = result["records"]
            self.assertEqual((assumed["samples"],assumed["alarms"],assumed["sourceProfile"]),(4,3,"assumed-srgb"))
            self.assertEqual(embedded["sourceIccSha256"],proof.sha(srgb))
            self.assertEqual((embedded["samples"],embedded["alarms"],embedded["sourceProfile"]),(4,3,"embedded-rgb"))
            self.assertEqual(jpeg["samples"],4)
            self.assertNotIn("sourceIccSha256",assumed)
            with pikepdf.Pdf.open(path) as pdf:
                resources=pdf.pages[0].obj["/Resources"]
                resources["/ColorSpace"]=pikepdf.Dictionary({"/DefaultRGB":pikepdf.Array([pikepdf.Name("/ICCBased"),pdf.pages[0].obj["/Resources"]["/XObject"]["/B"]["/ColorSpace"][1]])})
                with self.assertRaises(ValueError):
                    proof.image_rgb_samples(resources["/XObject"]["/A"],resources)

    def test_source_page_map_classifies_all_raster_pixels_and_preserves_input(self):
        icc=PROFILE.read_bytes()
        with tempfile.TemporaryDirectory() as root:
            directory=pathlib.Path(root)
            source=directory/"input.pdf"
            with pikepdf.Pdf.new() as pdf:
                page=pdf.add_blank_page(page_size=(144,144))
                page.obj["/Contents"]=pdf.make_stream(
                    b"1 0 0 rg 0 0 72 144 re f 0.5 0.5 0.5 rg 72 0 72 144 re f")
                second=pdf.add_blank_page(page_size=(144,144))
                second.obj["/Contents"]=pdf.make_stream(b"0.5 0.5 0.5 rg 0 0 144 144 re f")
                pdf.save(source)
            (directory/"output.icc").write_bytes(icc)
            digest=proof.sha(source.read_bytes())
            output=directory/"map.json"
            with self.assertRaises(ValueError):
                proof.run_source_gamut_map(source,output,1,"0"*64,proof.sha(icc))
            with self.assertRaises(ValueError):
                proof.run_source_gamut_map(source,output,3,digest,proof.sha(icc))
            self.assertFalse(output.exists())
            report=proof.run_source_gamut_map(source,output,1,digest,proof.sha(icc))
            bundle=json.loads(output.read_text())
            self.assertEqual(report,bundle["report"])
            self.assertEqual((report["width"],report["height"],report["dpi"]),(72,72,36))
            self.assertEqual(report["alarmPixels"],72*36)
            rgb=base64.b64decode(bundle["preview"]["rgbBase64"])
            mask=base64.b64decode(bundle["preview"]["maskBase64"])
            self.assertEqual(proof.sha(rgb),report["rgbSha256"])
            self.assertEqual(proof.sha(mask),report["maskSha256"])
            for index in range(72*72):
                self.assertEqual(bool(mask[index//8] & (128>>(index%8))),index%72<36)
            second=proof.run_source_gamut_map(source,directory/"second.json",2,digest,proof.sha(icc))
            self.assertEqual(second["page"],2)
            self.assertEqual(second["alarmPixels"],0)
            self.assertNotEqual(second["rgbSha256"],report["rgbSha256"])
            self.assertEqual(proof.sha(source.read_bytes()),digest)
            with self.assertRaises(ValueError):
                proof.run_source_gamut_map(source,output,1,digest,proof.sha(icc))

    def test_monitor_proof_uses_tagged_relative_and_absolute_transforms(self):
        icc=PROFILE.read_bytes()
        monitor=ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        with tempfile.TemporaryDirectory() as root:
            directory=pathlib.Path(root)
            source=directory/"source.pdf"
            specimen(source,icc)
            profile=directory/"monitor.icc"
            profile.write_bytes(monitor)
            output=directory/"monitor-proof"
            digest=proof.sha(source.read_bytes())
            with self.assertRaises(ValueError):
                proof.validated_monitor_profile(icc)
            with self.assertRaises(ValueError):
                proof.run_monitor_proof(source,output,1,digest,proof.sha(icc),0,profile,"0"*64)
            with self.assertRaises(ValueError):
                proof.run_monitor_proof(source,output,1,digest,proof.sha(icc),1,profile,proof.sha(monitor))
            self.assertFalse(output.exists())
            report=proof.run_monitor_proof(source,output,1,digest,proof.sha(icc),0,profile,proof.sha(monitor))
            self.assertEqual(report["monitorIccSha256"],proof.sha(monitor))
            self.assertEqual(report["pdfSha256"],digest)
            self.assertEqual((report["width"],report["height"]),(192,192))
            self.assertEqual(json.loads((output/"monitor-report.json").read_text()),report)
            for mode,intent in (("relative",ImageCms.Intent.RELATIVE_COLORIMETRIC),("absolute",ImageCms.Intent.ABSOLUTE_COLORIMETRIC)):
                name=f"monitor-{mode}.png"
                with Image.open(output/name) as image:
                    self.assertEqual(image.info["icc_profile"],monitor)
                    self.assertEqual(image.mode,"RGB")
                    expected=ImageCms.profileToProfile(Image.new("CMYK",(1,1),(255,0,0,0)),
                        ImageCms.getOpenProfile(io.BytesIO(icc)),ImageCms.getOpenProfile(io.BytesIO(monitor)),
                        renderingIntent=intent,outputMode="RGB")
                    self.assertEqual(image.getpixel((40,60)),expected.getpixel((0,0)))
                self.assertEqual(proof.sha((output/name).read_bytes()),report["artifacts"][name])
            self.assertEqual(proof.sha(source.read_bytes()),digest)
            self.assertEqual(profile.read_bytes(),monitor)
            with self.assertRaises(ValueError):
                proof.run_monitor_proof(source,output,1,digest,proof.sha(icc),0,profile,proof.sha(monitor))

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
