# Press PDF output and ink management

The publication profile's export panel includes a separate **Press output and
inks** section, also available from the publication editor’s export ribbon. Settings are saved in `PublicationStyle.printProduction`, travel
with OMI documents/templates and survive publisher-profile JSON export/import.
Ordinary and interactive PDF exports retain their existing behavior.

## Preview and final acceptance

Page dimensions and press settings are local drafts while editing the press
panel. **Prepare print preview** immediately opens a full-viewport review
workspace at every screen size, with source preparation / worker progress and
a cancel action. It retains native dialog focus isolation, not browser fullscreen
permissions. The PDF uses remaining viewport space, with separately scrollable
inspection details collapsed by default; the structural and independent
validation status remain visible in the summary. Paging, zoom, proof links
and explicit finalization remain available. On very short screens the body can
scroll to keep all controls accessible. It renders the actual ICC-converted PDF and shows
it with the structural inspection, independent-validation status, page count,
page sizes/bleed, embedded-font count, retained spot plates and package contents.
The full print report is expandable. A lazily loaded, pinned PDF.js viewer draws
the selected page to a bounded canvas, with paging and zoom; no browser PDF
plugin or iframe is used. It receives only verified local PDF bytes, disables
annotation/XFA interaction and does not mount document scripting. The original
PDF remains available through proof links. Display failures are shown explicitly.
Worker/session failures, stale source changes and a client deadline are also
reported in the modal. Cancel aborts the request; a late response cannot overwrite
a new attempt. Rehydrating an identical revision does not discard its preview. This remains a
screen preview, not an ICC soft proof or printer approval.

Existing author edits are checkpointed before capturing the source, so an idle
checkpoint does not discard a long-running render. Press drafts stay detached.

Only **Finalize settings and prepare package** saves the reviewed settings and
prepares delivery. It adopts the exact detached revision rendered for review,
including any pending author edits, and packages the exact PDF bytes already
shown; it does not rerender. Closing a preview keeps settings as drafts. Editing
settings, changing the manuscript or publication style, or closing the workspace
invalidates review. A late response for an obsolete document cannot be accepted.
The selected API server and publisher identity are rechecked before acceptance.
Failed renders and rejected output reports cannot save draft settings.

## Delivery

Choose PDF/X-4 (ISO 15930-7) or PDF/X-1a:2001 (ISO 15930-1), the output condition,
rendering intent, black-point compensation, bleed and crop marks. ISO A3–A6 and
B4–B6, US Letter/Legal and 6 × 9 inch presets set the actual finished page size;
custom sizes remain available. The inch formats are not labeled ISO formats.

The ZIP contains `publication.pdf`, `print-report.json`, `print-validation.pdf`, `printer-checks.json`, `print-job.json`,
`print-job.txt` and delivery notes. The
normal OMI build sidecar identifies the exact ZIP and renderer input. The report
also hashes the PDF, pre-conversion PDF and actual embedded ICC profile, records
Ghostscript's version and every print setting, and lists final page dimensions,
bleed, embedded-font count, matched vector colors and retained spot plates.

1. Vivliostyle renders the existing typeset publication with real CSS bleed and
   without crop marks or interactive links.
2. Inside the existing isolated PDF worker, pypdf replaces selected vector RGB
   operators with process CMYK or named `/Separation` colors with CMYK alternate
   spaces and tint transforms. It preserves pure RGB vector black as DeviceGray
   unless explicitly remapped, preserves or disables overprint as selected, and
   makes process paper-white knock out. White/varnish spot plates remain distinct
   from paper-white. Raster images are not recolored using vector selectors.
3. TrimBox/BleedBox are established from the actual rendered bleed. Registration
   crop marks use the special `/Separation /All` color (CMYK alternate 100/100/100/100)
   outside BleedBox, with a 3-point gap, so marks reach spot plates as well. No marks
   are added to manuscript artwork. All final boxes are inspected.
4. For simple axial and radial DeviceRGB shadings, the worker samples each
   linear RGB segment through LittleCMS with the approved output ICC, intent
   and black-point compensation. The one-dimensional CMYK functions preserve
   the gradient geometry, not a bitmap of the figure. Neutral luminosity ramps
   use DeviceGray coverage. Unsupported functions and shadings shared between
   ink and mask contexts stay with Ghostscript.
   Ghostscript converts images and remaining colors using the selected CMYK ICC
   profile, retains separations and embeds fonts. PDF/X-1a flattens transparency;
   PDF/X-4 permits live transparency. No image downsampling is requested.
5. The PDF/X-1 ArtBox behavior of Ghostscript 10.x is normalized to the prepared
   TrimBox/BleedBox after checking equal page count, size and rotation. The final
   PDF is parsed again: ICC bytes and identity, PDF/X declaration, fonts, page
   boxes and active annotations are checked. Conversion fails on failed checks.

## Optional printer marks and control patches

Crop marks remain independently switchable. Older documents retain their
existing crop setting and disable all new marks. New controls are optional:

- Registration targets use the `/All` separation to reach every plate.
- Dashed bleed-boundary marks identify the BleedBox independently of trim marks.
- Color patches contain 100% and 50% C, M, Y and K plus one full-tone patch per
  configured spot ink. Printed labels S1, S2, etc. map to `spotControlPatches` in
  the report. They intentionally add the selected spot plates even if artwork
  does not otherwise use the ink.
- An eleven-step 0–100% K wedge provides gray control patches.
- Page identification prints physical PDF page/total, PDF/X target and condition
  in an embedded 6-point fixed-width font. It does not infer printed pagination,
  film-separation names, filenames or current time.
- Manual horizontal/vertical fold indicators measure from the top/left trim
  edge. They appear on every physical page; out-of-page positions fail. These
  indicators do not perform imposition or define creasing/die-cutting paths.

The gap is measured **outwards from BleedBox**, including half-stroke clearance;
line length and width are editable. Artwork is clipped to BleedBox before the
outside marks are appended. MediaBox/CropBox expand to contain every mark;
TrimBox, BleedBox, artwork scale and page count remain unchanged. Control
patches retain their 5 mm size and wrap to additional outside rows on narrow
pages. Fold indicators and registration targets have separate outside bands.
All added mark elements are checked for nonintersection with the bleed before
conversion, and the exact converted PDF appears in the existing review flow.

These are generic OMI color/gray controls, not FOGRA MediaWedge, a certified
control strip or a press-specific densitometry target. Printers may request only
crop marks and add their own controls at imposition; choose their required set.

## AM, FM and hybrid screening requests

The optional screening selector records the printer's default, AM, FM or hybrid
request. AM exposes ruling in lpi, dot shape and CMYK angles. FM exposes minimum
dot size in micrometres, without AM angles. Hybrid exposes both. Initial numeric
values are editable starting points, not recommendations for a particular press.

`print-job.json` and the human-readable `print-job.txt` bind these instructions
to the exact PDF SHA-256. The ticket states `execution: printer-rip` and
`appliedToPdf: false`; explicit requests require printer confirmation. No RIP
command, halftone dictionary or page rasterization is applied. Text and graphics
retain their vector representation. This is an OMI instruction sheet, not JDF
or a vendor-specific RIP preset. The sheet is visible in the review before
acceptance and travels in the same final ZIP as the reviewed PDF.

## Inks and limits

Each swatch maps one exact six-digit RGB vector color to explicit CMYK values
or a named full-tone spot ink. Names and source RGB selectors must be unique.
Spot names `All`, `None`, `Cyan`, `Magenta`, `Yellow`, `Black` are reserved. Spot
alternate colors are user supplied, not a licensed Pantone library or measured
spectral ink definition. Matching allows PDF numeric rounding of 0.00002 in a
normalized RGB component. DeviceRGB `rg/RG` and `cs/sc[n]` operators are supported,
including nested Form XObjects. ICC-based source spaces are not treated as sRGB.

New inks start with CMYK values estimated from their RGB selector. Selecting a
new RGB color resets that ink's CMYK values and preview to the corresponding
screen approximation. CMYK channels remain independently editable; **Reset CMYK
from RGB** restores the estimate without changing the selector, ink name, type
or overprint. This also repairs existing swatches initialized with the old red
default. Stored mappings are not recalculated when opening a document. For spot
inks these CMYK values are the alternate color, not a measured ink formula.
The estimate uses no ICC profile and does not replace printer-supplied CMYK
values or the export image conversion. Manual channel edits continue to control
the output and screen swatch, independently of the RGB selector.

The selectable ink limit is enforced on **explicit process swatches**. Image
separation and its TAC are determined by the installed printer ICC profile; the
application does not relabel a mean coverage measurement as a maximum pixel TAC
or silently scale CMYK channels. A printer requiring a lower TAC must supply an
appropriate profile or validated device-link workflow. RGB previews are simple
screen approximations, not ICC soft proofs. Existing CMYK vectors supplied by
the swatches are interpreted in the selected output condition.

Built-in inspection is not independent ISO certification. `independentPdfXValidation`
is `not-run` unless a configured independent validator passes for the exact PDF
and requested standard. Image TAC/effective resolution, actual artwork coverage
across the bleed, trapping, separations proof and printer approval remain part
of production acceptance. The report makes these exclusions explicit.

### Configure the independent-validator connection

Open **Integrations → Print validation → Configure**, or the connection setup
in the print-production panel, to inspect the validator on the currently
selected workstation or Studio server. **Check connection** sends no manuscript
content. **Check test specimen** explicitly runs a fixed, administrator-approved
sample through the installed engine when that sample is configured. The screen
shows engine/version, available profiles, policy, last check and specimen result.

Connection and sample results do not validate the current publication. The real
production PDF still needs its own exact-file independent-validation result.
Licenses, executable paths, qualified profiles and institutional policy remain
operator-managed. See [print-validation integration](architecture/press-validation-integration.md)
for the UI states, sample configuration, transport and acceptance boundaries.

## Worker installation

For the additional marks and screening-request fields, refresh both compiled
`services/pressPdf.js` and `services/pressPdfPython.js` in the standalone worker,
then restart and exercise the real socket. An older worker rejects the new
settings rather than silently omitting selected marks. Existing requests with
no optional fields remain valid. The screening request is carried in the ticket,
not applied by the worker.

The API never runs Ghostscript or Python locally, including in development. The
new `press` operation uses the existing Unix socket, per-owner quota, size limits,
process-tree termination and network-denied systemd worker. Missing worker/tools,
wrong ICC checksum or invalid output fail closed; there is no RGB-PDF fallback.

For the Ubuntu 24.04 Plesk host, prepare the optional tools with:

```bash
# Run in the server ROOT terminal, from a reviewed checkout.
bash scripts/prepare-press-tools-ubuntu2404.sh --install
bash scripts/prepare-press-tools-ubuntu2404.sh --check
```

This pins Ghostscript 10.08.0 to the official source-archive SHA-256 and pypdf
7.2.0 and Pillow 12.3.0 to their PyPI wheel SHA-256 values. It builds in a private `/var/tmp` directory and
installs in versioned `/opt/omi-print` prefixes. Python uses its own virtual
environment. The first build uses one compiler job at lowered CPU priority;
its log is `/var/log/omi-print-tools-install.log`. Existing Studio repositories,
worker configuration and active services are not changed by this preparatory
script. Root is required for packages and `/opt`; the Plesk domain SSH account
is not sufficient. No OS upgrade or reboot is performed.

Use the printed paths for the subsequent worker configuration:

```ini
PRINT_GHOSTSCRIPT_BIN=/opt/omi-print/ghostscript-10.08.0/bin/gs
PRINT_PYTHON_BIN=/opt/omi-print/python-pypdf-7.2.0/bin/python
```

The next tools-only preparation step is:

```bash
python3 scripts/prepare-press-profiles.py --install
```

It fetches the original ZIP packages directly from ECI over HTTPS, pins both
archive and profile SHA-256 values, checks CMYK printer headers and installs
unmodified FOGRA51/52/39 profiles under `/opt/omi-print-profiles/eci-2015`.
Original ZIPs, including ECI documentation/notices, are retained under `source`.
FOGRA39 is the legacy ISO Coated v2 profile for printers requiring that condition;
new production should select the output condition agreed with the printer.
No profiles are bundled in Studio, existing mismatched files are refused, and
no service configuration or restart is performed by this step.

The standalone worker dependency/module update, actual profile-path configuration
and a real socket smoke test are still needed before activating press output.

Install a maintained Ghostscript **10.05+ within 10.x**, Python 3 and **pypdf 5+**
on the worker host. For vector gradient conversion also install Pillow with
LittleCMS in the **same** `PRINT_PYTHON_BIN` environment. Debian 13 provides
`ghostscript python3-pypdf python3-pil`. Older workers without Pillow keep the
Ghostscript CMYK conversion, which may rasterize gradients. Re-run the installer
and `--check` above on Ubuntu, then deploy the updated worker modules.
Ubuntu 24.04's default Ghostscript may be older; provision a supported build in
the isolated worker before enabling press output. The standalone worker additionally needs the existing server dependency **zod
4.6.6**, installed in its own root-owned prefix (not a symlink into the vhost):

```bash
env PATH="/opt/plesk/node/24/bin:$PATH" /opt/plesk/node/24/bin/npm install \
  --prefix /opt/omi-pdf-worker --save-exact --ignore-scripts --omit=dev \
  --no-audit --no-fund zod@4.6.6
```

Install the compiled `services/pressPdf.js` and `services/pressPdfPython.js`
beside the existing worker modules. The press module is imported only for a
press task, so a missing optional print dependency cannot stop normal PDF/EPUB
worker startup. Existing Vivliostyle 11.0.4 and browser requirements still apply. Preserve the worker's sandbox settings.

Create `/etc/omi-pdf-worker/press.env`, read by the supplied systemd unit:

```ini
PRINT_GHOSTSCRIPT_BIN=/usr/bin/gs
PRINT_PYTHON_BIN=/usr/bin/python3
PRINT_ICC_FOGRA51=/opt/omi-print-profiles/PSOcoated_v3.icc
PRINT_ICC_FOGRA51_SHA256=<actual-64-character-sha256>
PRINT_ICC_FOGRA52=/opt/omi-print-profiles/PSOuncoated_v3_FOGRA52.icc
PRINT_ICC_FOGRA52_SHA256=<actual-64-character-sha256>
PRINT_ICC_FOGRA39=/opt/omi-print-profiles/ISOcoated_v2_eci.icc
PRINT_ICC_FOGRA39_SHA256=<actual-64-character-sha256>
PRINT_ICC_PRINTER_CMYK=/opt/omi-print-profiles/printer.icc
PRINT_ICC_PRINTER_CMYK_SHA256=<actual-64-character-sha256>
```

Only install the profiles actually used. The worker account must be able to read
them; keep profiles and executables administrator-owned and not user-writable.
The file must contain profile/tool settings only, never API credentials. ICC files
are copied to a private job directory and validated as complete CMYK printer
profiles with a pinned SHA-256. Clients cannot supply paths, ICC bytes or commands.
After deployment, reload systemd and restart the worker through the normal
approved server-maintenance procedure. No database migration is needed.

FOGRA51/52/39 are printing-condition labels, not bundled profile files. Obtain
the correct profiles from ECI or the printer, check their licenses and approve
their hashes before configuration. No proprietary profiles are redistributed.

An optional independent validator adapter is configured with the absolute path
`PRINT_PDFX_VALIDATOR_BIN`. It receives three arguments: `pdfx-4` or `pdfx-1a`, the
local PDF filename, and a local JSON report filename. It must independently check
the **whole** chosen PDF/X standard and return exit code zero and precisely:

```json
{"valid":true,"standard":"pdfx-4","sha256":"<exact-PDF-sha256>","name":"<validator>","version":"<version>"}
```

A missing, negative, stale, malformed or mismatched configured validator report
blocks delivery. The adapter runs with the same filtered environment, timeout
and worker isolation. No validator is automatically selected or simulated.

Set `PRINT_PDFX_VALIDATION_POLICY=required` in the isolated worker environment
(not the API or manuscript) to refuse jobs before rendering when the adapter is
missing. The default is `optional`; an invalid policy, relative/empty executable,
or any configured validator failure blocks delivery in either mode. The adapter
must be check-only: a changed PDF digest after validation rejects the artifact.
The report records policy and validator identity, version, standard and exact PDF
SHA-256. The frontend rejects contradictory evidence; older optional workers
with only validator name/version remain readable. The review distinguishes
structural success, independent validation, and an unverified ISO claim.

For deployment, choose a real licensed PDF/X validator (for example [callas
pdfToolbox CLI](https://callassoftware.com/products/pdftoolbox/)) with the full
check-only profiles for both requested standards. Verify licensing and operation
inside the network-denied worker; do not enable fixups, and qualify the adapter
with known valid and invalid specimens for each profile before requiring it.
[veraPDF](https://docs.verapdf.org/validation/) supports PDF/A and PDF/UA, not a
substitute for PDF/X conformance validation. The synthetic test adapter exercises
only the integration contract, not ISO conformance. No vendor binary, license,
or production configuration is installed by this change.

## Verification and sources

The `Press PDF and ink production` workflow installs real tools in Debian 13 and
converts actual PDFs for both targets; tests assert embedded ICC bytes, fonts,
A4 trim, 3 mm bleed and a named spot plate. Unit/API tests also cover settings
round trips, authenticated owner routing and rejection of invalid input.

- [Library of Congress — PDF/X-1a:2001 identification](https://www.loc.gov/preservation/digital/formats/fdd/fdd000124.shtml)
- [PDF Association — PDF/X technical requirements](https://pdfa.org/technical-side-and-requirements-of-pdfx/)
- [Ghostscript — vector devices and PDF/X](https://ghostscript.readthedocs.io/en/latest/VectorDevices.html)
- [ICC registry — FOGRA51](https://registry.color.org/cmyk-registry/fogra51)
- [ICC registry — FOGRA52 profile and separation details](https://registry.color.org/profile-registry/PSOuncoated_v3_FOGRA52)

Further references for marks and screening:

- [Adobe — printer mark controls](https://helpx.adobe.com/indesign/desktop/print/page-set-up-and-printer-marks/set-printer-marks.html)
- [Adobe — bleed, slug and mark placement](https://helpx.adobe.com/indesign/desktop/print/page-set-up-and-printer-marks/print-bleed-and-slug-areas.html)
- [Keskeny Nyomda — its specific delivery requirements](https://keskenynyomda.hu/segitseg/anyagleadas/altalanos-technologiai-kovetelmenyek/)
- [Heidelberg — AM, FM and hybrid screening parameters](https://onlinehelp.prinect-lounge.com/Prinect_PDF_Toolbox/Version2021/en/Prinect/Screening_selector/Screening_selector-4.htm)

### Press response deadlines and diagnostics

For the Plesk API proxy, use a dedicated `/api/publication/render/press` location with `proxy_read_timeout 650s` (leave other API routes unchanged). The API's press socket inactivity timeout is 600 seconds; the worker allows 610 seconds after receiving the complete admitted press request. Header/body timeouts and non-press defaults are unchanged. Per-stage subprocess limits still apply; this is not an unlimited job runtime. Deploy the updated worker modules, including `security/pdfWorkerTransport.js`, and restart the worker separately from the API. On failure inspect the service logs for `[press-worker]` and `[press-api]`; these contain fixed stage/status codes, not document content or subprocess output. A capacity rejection can occur while an earlier disconnected request is still completing.

### Long-document Ghostscript conversion

The press worker allows 240 seconds for Ghostscript by default. Operators may set `PRINT_GHOSTSCRIPT_TIMEOUT_SECONDS` (integer 120–300) in the isolated worker's `press.env`. Each conversion subprocess is additionally limited by the remaining press job budget (600 seconds minus a 15-second cleanup reserve, counted from worker execution including HTML rendering). Other subprocess defaults, the 64 MiB PDF limit, worker admission and sandbox are unchanged. This is not a durable async queue or a guarantee of completion for all long documents. The worker logs fixed stage names, timeout/exit/size categories and elapsed milliseconds only; it does not log subprocess output, manuscript text or file paths. After deploying, synchronize `services/pressPdf.js` into the isolated worker and restart it. A Ghostscript output size check uses file metadata rather than loading a second unused PDF buffer.

The compact web layout keeps the active export panel mounted when crossing the 720px preview-only breakpoint. Hiding the desktop ribbon must not discard the reviewed artifact, revoke its URL or cancel generation. A compact export toggle remains available without exposing editing controls; the native mobile reader policy is unchanged. The viewport regression verifies the same PDF URL and request count across resizing, page navigation, cancellation and reopening in the compact layout.

The preview retains the verified PDF Blob and report, not a prebuilt ZIP. On finalization, the STORE package is assembled with bounded CRC reads and immutable Blob parts; a changed source or unmounted review rejects the result before adopting settings. No second PDF request is made. The JSON/base64 transport still requires the complete response, and renderer memory and long-volume pagination remain separate performance concerns.

### Reduced worker memory copies and stage timing

The worker retains the existing JSON/base64 wire format and exact PDF/X checks.
The Python readers receive open seekable file handles rather than path strings
(which pypdf can eagerly copy into memory); these remain open until the isolated
subprocess exits. The renderer rejects oversized artifacts before the normal
read and retains a post-read bound. The source PDF is passed through byte views
instead of copied, and the ICC digest is calculated once. Validator mutation
checks hash the complete output using 256 KiB reads with a strict size bound.
The response encoder uses 768 KiB input chunks (1 MiB base64 strings) and one
preallocated response buffer. The original full PDF and response buffer still
coexist; this is not a streaming HTTP protocol. Worker sandbox, quotas, PDF size
limit, Ghostscript flags and independent validation remain unchanged.

Successful stage logs now include fixed names and elapsed milliseconds for
render-html, ghostscript-version, prepare-pdf, ghostscript-conversion,
normalize-boxes, inspect-pdf, optional independent-validation and build-report
(response encoding plus total conversion time). They contain no document text,
paths or subprocess output. Compare the same issue on the same host with the
same profiles and validator policy. File-backed parsing may trade memory for
seek I/O; no speedup is assumed without measurements. Rebuild and deploy the
isolated worker modules (services/pressPdf.js, services/pressPdfPython.js,
services/vivliostylePdfRenderer.js, workers/pdfWorkerServer.js) and restart the
service using the existing deployment procedure after the release is verified.

## Independent open-source partial preflight

The optional `scripts/partial-pdfx-preflight.py` runs a separate QPDF-based
parser (pikepdf 10.18.3) against the final PDF without rewriting it. Ten
check groups cover strict parsing/syntax, encryption, OMI PDF/X declaration,
embedded CMYK printer ICC header, explicit and nested page boxes, stored font
program presence, embedded attachments, ICC tag table bounds and usable
Little CMS CMYK/Lab transforms (Pillow 12.3.0), selected color-space rules
and transparency checks. These are conservative OMI press
delivery rules, **not all ISO 15930 requirements**. In particular, full ICC tag semantics, XMP consistency, actual glyph usage, complete
color-space resolution, all transparency semantics, TAC, image resolution
and full PDF/X compliance are not established. The PDF/X-1a check rejects
explicit RGB operators, disallowed resource color spaces and selected live
transparency features. PDF/X-4 permits live transparency; selected structural
checks do not establish its complete conformance. The
synthetic tests deliberately do not represent certified PDF/X specimens.

Run the standalone command in a disposable, resource-limited environment:
```bash
python scripts/partial-pdfx-preflight.py pdfx-4 publication.pdf partial-report.json
```
The report path must be new. Exit codes: 0 = listed partial checks passed,
1 = checks failed, 2 = error/incomplete. JSON records exact PDF SHA-256,
parser version, scope and per-group status; it never emits a full-validator
`valid:true` claim.

For an administrator-reviewed worker deployment, create a separate root-owned
Python 3.12 virtual environment with pikepdf 10.18.3 and Pillow 12.3.0 (verify package provenance
and dependencies) and install the script in that prefix. Use a root-owned
executable launcher calling that environment's absolute Python binary with
`-I` and the script's absolute path, forwarding exactly the three arguments.
Set in the isolated worker's press.env:

```ini
PRINT_PARTIAL_PREFLIGHT_BIN=/opt/omi-print/preflight/bin/omi-partial-preflight
```

The example path is not automatically installed. Deploy the updated compiled
pressPdf.js and restart the isolated worker after testing the launcher under
the worker account and sandbox. No change to Ghostscript, pypdf or the API
environment is required. Unconfigured installations continue to work.
A configured partial checker fails closed on failure, timeout, malformed
evidence or PDF mutation. Successful evidence is included in print-report.json
and displayed separately in the preview. It never satisfies
PRINT_PDFX_VALIDATION_POLICY=required, which still requires a genuine
full-standard validator. Qualify against real output before production use.

References: [pikepdf syntax checks](https://pikepdf.readthedocs.io/en/stable/api/main.html),
[PDF Association technical requirements](https://pdfa.org/technical-side-and-requirements-of-pdfx).

### Advisory production observations

The partial checker now reports `productionMetrics` separately from the ten
pass/fail groups. It records the largest explicit DeviceCMYK operator sum
(not necessarily painted), largest encoded pixel sum for a bounded subset of
unfiltered or single Flate-compressed 8-bit DeviceCMYK images with default
decoding, no predictors and no masks, and
minimum measured image-axis DPI across page/Form placements (including nested
matrix transforms, repeated placements and page UserUnit). The image sample
budget is one million pixels. Other compressed images, alternate color spaces,
patterns, Type 3 glyphs, soft-mask and annotation rendering and complex RIP
operations are not comprehensively measured. Skipped images and unsupported
placements are counted; missing measurements remain null, not zero. The
overprint declaration counts inspect /OP, /op and /OPM types and values, not
actual plate interaction. All observations are advisory, not a RIP simulation,
a global maximum TAC, a printer-specific DPI threshold or an ISO pass claim.
The preview shows observations separately and reports incomplete samples.
No fixed TAC or DPI threshold blocks delivery; printer requirements differ.

### Printer-defined advisory profile and downloadable summary

An optional named profile travels with the publication print settings and publisher profile. Each limit can be disabled independently (null): explicit vector CMYK sum, sampled image CMYK sum, minimum measured image-axis DPI, plus a warning for invalid overprint declarations. Results distinguish measured within limit, warning and not measured. They do not block delivery, certify the PDF or imply complete sampling. The profile does not change ink conversion or replace the existing explicit-swatch limit. The ZIP additionally contains printer-checks.json (thresholds and exact PDF digest) and print-validation.pdf (fixed English, one-page human-readable advisory summary, ordinary PDF, not PDF/X or a certificate). The PDF is also downloadable from the review. The detailed print-report.json remains authoritative. No new runtime PDF library or network service is required.

### Ubuntu 24.04 tools-only installation and licensed callas bridge

From a reviewed checkout in the root terminal:

```bash
bash scripts/prepare-pdfx-preflight-ubuntu2404.sh --install
bash scripts/prepare-pdfx-preflight-ubuntu2404.sh --check
```

This installs python3-venv if needed, a separate virtual environment under
/opt/omi-print/preflight, the pinned direct dependencies pikepdf 10.18.3 and
Pillow 12.3.0 and root-owned executable launchers. All four application wheel dependencies (including lxml and packaging) are
version- and SHA-256-locked for CPython 3.12 on Linux x86-64 and ARM64.
The OS packages and Python bootstrap pip are managed by Ubuntu, not this lock. It refuses to
overwrite an existing installation. No worker environment, API configuration,
service restart, vendor binary, proprietary profile or license is installed.
Use the printed partial launcher in the worker press.env after deploying the
matching worker code and testing the actual sandbox.

For the optional full validator, install and license the vendor CLI using
the vendor's instructions, then obtain independent check-only full-standard
profiles from the vendor or a qualified prepress specialist. The stock
"Verify compliance with PDF/X-1a" profile is documented as checking the 2003
edition, whereas OMI targets PDF/X-1a:2001; do not substitute that profile as
evidence of exact 2001 conformance. The PDF/X-4 profile must likewise match the
target, not PDF/X-4p or a conversion profile.

Use scripts/callas-validator.example.json as a template for
/etc/omi-pdf-worker/callas-validator.json. Pin the absolute binary and each
profile to administrator-approved SHA-256 values, and record the exact
whitespace-normalized output of pdfToolbox --version. The executable, config,
profiles and their ancestors must be root-owned and not group/other writable;
symlinks are refused. Keep vendor libraries, resources and licenses protected
as well. The example deliberately contains no usable hashes and qualified=false.

Before setting qualified=true, independently qualify the exact CLI version
and exact profiles against known-conforming and known-nonconforming PDFs for
each edition (including a wrong-edition specimen, a missing output intent,
unembedded fonts and other standard-specific failures). Review that the
profiles contain no fixups, no skip paths and all required checks. Record the
specimen provenance, hashes, expected outcomes and actual vendor results.
Repeat qualification on any vendor/profile update. No synthetic adapter test
can establish this. The operator's approval is a trust boundary, not a proof
generated by the bridge.

After qualification, install the completed JSON file root-owned, readable by
the isolated worker, and configure:

```ini
PRINT_PDFX_VALIDATOR_BIN=/opt/omi-print/preflight/bin/omi-callas-validator
# Only after successful sandbox smoke testing:
PRINT_PDFX_VALIDATION_POLICY=required
```

The bridge uses the documented callas profile return code 0 (no hits or
fixups); even informational hits (1) are rejected conservatively. It also
requires a fresh well-formed XML report, the approved version, matching hashes,
no new PDF and an unchanged private input copy and original. It does not infer
a verdict from an invented XML schema. The original XML report is temporary;
the existing worker JSON stores the normalized vendor identity and PDF digest.
A full raw vendor report archive would require a separate protocol extension.
The CLI is given a filtered environment, runs within the existing isolated
worker and must operate without network access. Verify licensing and resource
access under the actual worker account; do not weaken sandboxing to make a
license server work. The vendor process has a 100-second timeout, additionally
bounded by the worker's existing per-stage and overall deadlines.

Vendor references:
- https://help.callassoftware.com/m/pdftoolbox/l/658832-results-return-codes-error-codes-and-reason-codes
- https://help.callassoftware.com/a/660095-creating-a-report-using-profiles
- https://help.callassoftware.com/m/pdftoolbox/l/1578544-predefined-profiles

### Generated artifact qualification in CI

The existing Debian press-production job retains its generated font/spot and
printer-mark fixtures for both target standards. A separate Ubuntu 24.04 job
installs the hash-locked independent checker and checks those exact PDFs,
including the real Ghostscript output, not merely synthetic headers. Reports
are uploaded as CI artifacts, including available failed reports; the job fails
if any required generated specimen is missing or fails a partial check. This
is still not independent full ISO certification or real-issue qualification.

### Live isolated-worker validation smoke

After merging, installing the partial-preflight tools, deploying the matching
compiled worker modules and restarting the worker during a maintenance window,
verify the actual systemd service. A successful installer or local Python test
does not establish that the worker has loaded the environment or can execute the
checker in its sandbox.

For the initial partial-only configuration, keep existing ICC and renderer
settings in `/etc/omi-pdf-worker/press.env` and add or update these entries
without duplicating keys:

```ini
PRINT_PARTIAL_PREFLIGHT_BIN=/opt/omi-print/preflight/bin/omi-partial-preflight
PRINT_PDFX_VALIDATION_POLICY=optional
```

For this partial-only test the full-validator binary must be unset; do not remove
a previously qualified, required validator to make the smoke test pass. Use the
appropriate expected policy instead. The installer does not change this file.
Check the merged compiled module is deployed before restarting. No API .env,
nginx setting or sandbox relaxation is needed.

From the reviewed checkout run the following under an existing non-root
authorized socket client account (normally the Studio API service user, with
access to /run/omi-pdf-worker.sock). Use the actual approved ICC SHA-256 from
the worker configuration, not a guessed checksum:

```bash
/opt/plesk/node/24/bin/node scripts/acceptance/press-validation-live-smoke.mjs \
  --standard=pdfx-4 --condition=fogra51 \
  --icc-sha256=<approved-64-character-lowercase-hex-digest> --expect-full=not-run
```

Replace the placeholder before executing. Run one job at a time during a quiet
maintenance window; the command uses the real production admission slot, does
not retry and sends only a synthetic one-page document. It does not read or
change private documents, API credentials or service configuration, and does
not persist PDF bytes. It checks the PDF, ICC and partial-preflight digests, all
ten partial groups, worker policy, validator identity and evidence consistency.
A missing partial report or a legacy report without a policy fails the test.
The output is a compact JSON receipt with elapsed time, not an ISO certificate.

Repeat with `--standard=pdfx-1a` if that edition is in use. After separately
qualifying and configuring the licensed full validator, use
`--expect-full=passed` for optional policy or `--expect-full=required` for
required policy. The probe always requires a successful partial checker too.
The full validator remains a separate trust boundary. A synthetic positive
smoke test does not qualify a vendor profile or replace negative specimens,
the authenticated UI/package acceptance or printer approval.

If the command fails, inspect the fixed worker stage logs (without sharing
credentials or the complete environment):

```bash
systemctl is-active omi-pdf-worker.service omi-pdf-worker.socket
journalctl -u omi-pdf-worker.service -n 50 --no-pager
```

Look for validation-policy, partial-preflight or independent-validation failure
stages. Do not change the required policy to bypass a failure. The helper's
`--self-test` uses synthetic evidence only and contacts no service.


### API/worker press capability compatibility

The press API now probes `GET /v1/press-capability` on the existing restricted
Unix socket before uploading a press job. The worker checks that its loaded
press module advertises the same wire contract as the socket server and
returns only `press-report/2`. No paths, tool versions, environment, policy,
owner identifiers or manuscript data are sent by this probe. It has a five
second deadline and 128-byte response limit. The negotiated marker is checked
again on the job and on the successful response. Other PDF/EPUB operations
are unchanged. This is a report compatibility marker, not a build fingerprint,
runtime dependency test or evidence of PDF/X compliance.

During rolling upgrades only a legacy HTTP 404 is accepted by default.
Unknown or inconsistent markers fail closed with PRESS_WORKER_INCOMPATIBLE.
After both API and worker have been updated and the operator smoke test has
passed, configure the API service environment (not the worker environment):

    PDF_WORKER_PRESS_CAPABILITY_REQUIRED=true

Restart the API under the established procedure. This rejects even legacy
workers without the probe endpoint. A worker unavailable or unable to load
its press module is not silently treated as legacy. Do not disable sandboxing
or fall back to API-side PDF processing.

Operator check through the real socket, as an authorized socket client:

    curl --fail --silent --show-error --max-time 5 \
      --unix-socket /run/omi-pdf-worker.sock http://localhost/v1/press-capability

Expected body: press-report/2. Update the worker server, transport and press
module together (and all other changed worker modules through the reviewed
deployment process). The probe is not a substitute for the live render,
import, press validation and authenticated preview/package acceptance checks.
A legacy worker replaced between probe and POST might still process the job;
a negotiated job's successful response without the expected marker is
rejected rather than delivered.


### Safe stage-level press diagnostics

The worker now transports fixed diagnostic codes for validation policy,
source rendering, ICC verification, preparation, Ghostscript, artifact
generation, structural inspection, partial preflight, full independent
validation and subprocess timeout. The API accepts only exact allowlisted
codes on a compatible 422 response; old workers and unknown failures retain
the generic processing error. Subprocess messages, paths, report contents,
manuscript data and environment variables do not cross this error boundary.
The preview translates these codes into English, Hungarian or German.
The codes identify a failed stage, not a proven root cause: for example,
a failed full-validator invocation does not distinguish an unavailable
validator from an actually nonconforming document. Font and geometry issues
are currently grouped under structural inspection. Page/object-level evidence
and safe per-check failure receipts are future work. No failure produces an
accepted PDF or weakens a configured validation policy.


### Single-page separation and ICC proof pilot

The operator-only pilot can be run separately from the Studio UI and worker endpoint. It reads
the exact reviewed press PDF and its single embedded CMYK printer OutputIntent,
verifies both SHA-256 digests, and renders one physical PDF page at 96 DPI
with Ghostscript 10's tiffsep device. Four actual eight-bit process-plate
rasters are retained as grayscale PNG (black = solid ink, white = no ink).
The sampled process TAC map sums inverted CMYK plate values (0–400%);
its grayscale value 0 denotes 0% and 255 denotes 400%. A separate binary
mask marks samples strictly above the operator-supplied TAC threshold.
The MediaBox includes printer marks, which can legitimately produce high TAC.

For a reviewed document with no reported or additionally rendered spot plates,
Little CMS transforms the assembled CMYK process raster to tagged sRGB
using relative and absolute colorimetric intents. The absolute rendering
can illustrate the profile's media-white effect; neither is calibrated
monitor proofing or a certified contract proof. With spot inks, RGB output
is deliberately suppressed. Additional spot separation count is recorded; v2 proof bundles additionally
export bounded individual renderer-named spot plates as described below. The process TAC
does not include spot coverage. This is diagnostic rasterization, not
production RIP, trapping, screening, a gamut-warning test, or validation
of PDF/X. No sampled pixel maximum proves that a finer resolution would
have the same maximum.

Use only reviewed PDF files on a disposable, unprivileged, offline test
environment with an OS sandbox, private working/output directory and disk
and memory quotas; never run the helper as root, the API user or a
privileged live-worker helper. Use the existing pinned preflight Python
environment and a security-maintained Ghostscript 10. The script does not
install software, update services, modify the PDF or expose an HTTP endpoint.
The PDF parser and rasterizer must remain inside the sandbox. Subprocess
CPU/address-space/file-size limits and a timeout are additional safeguards,
not a substitute for OS isolation. Single page, 64 MiB input, four million
pixels and bounded profile size are enforced.

From a reviewed checkout in that environment, substitute the digests and
document spot count from the reviewed print-report.json; use a new output
directory under your private working directory:

    /opt/omi-print/preflight/venv/bin/python -I scripts/press-separation-proof.py \
      publication.pdf proof-page-1 --page 1 \
      --pdf-sha256 <reviewed-pdf-sha256> \
      --icc-sha256 <reviewed-icc-sha256> \
      --spot-count 0 --tac-limit 300

The example threshold and zero spot count are not defaults or universal
printer recommendations. Use the actual printer threshold and report
values. Output includes cyan.png, magenta.png, yellow.png, black.png,
process-tac.png, process-over-limit.png, optional icc-relative.png and
icc-absolute.png, and proof-report.json containing hashes of the images.
Failed checks do not publish a completed proof directory. This is separate
from the press preview and delivery workflow; do not attach the files as
official production proofs. The synthetic CI fixture checks actual process
plates, expected 100%/300% regions, hash mismatches and spot suppression.
Selected-plate composites,
gamut warning, calibrated display profiles and full production acceptance
remain future work.


### Viewing local proof artifacts in Studio

After generating an advisory page proof with the operator helper, open the
full-screen preview of the same reviewed PDF. Expand **Color separations and
ICC proof**, select all PNG files plus proof-report.json from the proof
directory in the multi-file selector. The viewer checks the PDF and ICC
hashes, page count, spot count, page index, report bounds, static PNG
geometry and each artifact SHA-256. A proof for another PDF is rejected.
The imported page is selected automatically. Choose a single process plate,
TAC map, threshold mask, relative/absolute ICC view (when available), or the
normal PDF view. Zoom is shared with the PDF viewer. Navigating away from
the proof page returns to ordinary PDF rendering; navigating back permits
selection of the imported image again.

The UI retains at most one proof page (64 MiB total selected files,
16 MiB per PNG, four million pixels). A new import replaces the previous
one, and changing the reviewed PDF or closing the viewer drops the proof.
No upload, persistence, changes to the press settings or inclusion in the
final delivery archive. Hashes bind the local files to the report but
do not authenticate its author or prove the values were produced by the
operator helper; import only artifacts from a trusted run. The UI shows
reported measurements, not independently recomputed TAC. This increment
does not yet offer calibrated
monitor proofing.


### Optional on-demand server proof

The full-screen viewer also offers **Generate proof for this page**. This
sends the existing reviewed PDF, not new HTML or a new export, with a
bounded binary request containing its PDF/ICC hashes, physical page, page
count, reported spot count and explicit sampled-process-TAC threshold.
The saved printer profile's sampled-image limit is offered as a starting
value, if configured; the explicit swatch limit is not silently reused.
Changing pages does not automatically start a new job. Only one result is
retained. A cancelled client request discards late results; an already
admitted worker job can continue until its bounded processing deadline.

Enable only after staging acceptance. Fresh preflight tool installations
include the fixed root-owned /opt/omi-print/preflight/bin/omi-press-proof
launcher. For an existing installation, use a reviewed administrator-owned
copy of scripts/press-separation-proof.py, verify the existing prefix and
its ancestors are root-owned and not writable by the worker/web account,
and install the optional files without replacing the existing venv or
validators. The launcher must run the existing pinned Python interpreter:

    #!/bin/sh
    exec /opt/omi-print/preflight/venv/bin/python -I /opt/omi-print/preflight/lib/press-separation-proof.py "$@"

Install the script as root:root mode 0644 in lib and the launcher as
root:root mode 0755 in bin. Do not execute mutable checkout scripts as root
or grant deployment credentials additional privilege. Use the existing
controlled rollout to update the compiled API and worker modules together
(in particular pressPdf.js, pdfWorkerTransport.js and pdfWorkerServer.js).
Keep both API and worker disabled initially. After checking the installed
helper and sandbox on staging, set PRINT_PROOF_ENABLED=true independently
in the API service environment and in the isolated worker's press.env,
then restart the respective units through the approved procedure. The
worker only accepts ICC digests from its configured printer-profile SHA-256
allowlist. No API-side rendering fallback exists.

The authenticated route accepts an uncompressed, known-length octet-stream
up to 32 MiB of PDF plus 4096 bytes of metadata. It has a process-local
upload admission gate (two total, one per owner); the Unix socket worker
also applies its existing shared execution gate (two total, one per owner).
The proof helper has a 95 second subprocess deadline; the worker transport
uses a 110 second timeout and the viewer a 125 second deadline. The response
uses binary blocks rather than base64, limited to 24 MiB. Keep the existing
OS sandbox, resource limits and network denial unchanged. The reverse
proxy must support the bounded request length and response time; do not
raise global upload limits or disable isolation for this feature.

The browser verifies the same proof import contract including requested
page and threshold, image geometry, PDF/ICC and artifact hashes before
display. No result is added to the delivery archive or persisted. An old
worker, disabled feature, unsupported file, failure or quota rejection
leaves ordinary PDF viewing and local proof import available. The route
accepts caller-supplied PDF bytes from authenticated users; matching hashes
establish consistency, not a server-issued attestation of prior review.
The worker parses those bytes only within its restricted environment.
This remains advisory sampled process-plate evidence, not a final proof
certificate, spot-ink composite, or independent PDF/X validation.


### Interactive process plate inspector

With a verified one-page proof loaded, choose **Process plate inspector**
in the full-screen viewer. Each of the four process plates can be shown or
hidden independently, or all can be switched on/off. The local composite
uses a simple subtractive display approximation, not the printer ICC
profile. The existing relative/absolute ICC views remain separate.

Click the image or enter zero-based raster X/Y coordinates. The readout
uses the four original, inverted grayscale samples (0 = no ink,
255 = solid ink after inversion) and displays each channel's percentage
plus total process TAC, compared with the loaded proof's threshold.
Visibility, CSS scaling and device pixel ratio do not change this
measurement. The initial reading is the center of the imported raster.
It includes the sampled MediaBox and printer marks, and applies to one
96 DPI sample rather than a full-resolution production dot or averaged
area. It does not measure spot inks. Switching the displayed plates
does not rerender overprint or knockout interactions.

The client decodes static noninterlaced 8-bit grayscale PNG scanlines,
checks chunk CRCs and the expected decompressed length, and recovers
raw samples without browser display color management. Image dimensions
and compressed size are bounded to the existing proof limits; the
inflation stream is capped at the expected scanline length. Processing
yields periodically, is cancellable, and holds only the current proof
page. If the browser lacks support for the required decompression stream
or decoding fails, individual plate and PDF views remain available.
No new server request, PDF export, persisted measurement or final
delivery-package modification occurs when measuring or toggling plates.
The source proof remains advisory and hash matching is not a signature.


### Individual spot plates (proof report v2)

The helper exports additional Ghostscript tiffsep grayscale plates in
proof-report protocol omi-press-proof-pilot/2. Each additional renderer
label is paired with an ordinal artifact (spot-01.png through spot-08.png).
Only unambiguous bounded ASCII renderer filename labels are accepted; these
are not independently authenticated original PDF ink names. Names with
unsupported characters, duplicate labels, unexpected output filenames or
more than eight additional plates cause the proof to fail closed. There
is no silently truncated plate set. Ghostscript runs in the existing
unprivileged restricted environment; label-derived paths are never used
by the API or browser. The helper keeps the per-artifact 16 MiB and total
24 MiB response budget, including room for the report. The original
process-only v1 bundles remain readable by the updated server and browser.

The full-screen proof selector exposes each rendered spot plate separately
in grayscale (black means solid ink). Document-wide spot declarations do
not establish which spot plates occur on a particular page; a process-only
page may have no additional plate images. ICC composite previews remain
suppressed when spots are declared or detected, and the process TAC
map, threshold and point readout continue to sum C/M/Y/K only. This
increment does not simulate spot color appearance, combined spot/process
overprint or a production RIP. Update the reviewed root-owned Python
helper and compiled press service with the matching client before enabling
server proof v2; a legacy client or server cannot consume v2 bundles.


### Direct spot sample measurement

The process plate inspector additionally reads each available individual
spot plate at the same selected physical raster coordinate. Spot samples
are decoded sequentially, with the same bounded grayscale decoder, CRC
and inflation checks as process samples. At most eight spot planes from
the current proof page are held; changing pages or closing the inspector
cancels the scan and discards stale results. A missing or unreadable spot
plane is reported as unknown, never as 0%. Process samples are loaded
independently, so a failed spot read does not invalidate a valid process
measurement.

The separate named percentages describe coverage of the rendered spot
plate (0–100%), not an ICC alternate-color estimate. They are not added
to process TAC and are not compared to the printer's CMYK threshold.
The approximate process composite still excludes spot appearance;
switching process visibility cannot change either measurement. No new
server request or PDF export occurs.


### Rendered plate overlap diagnostics

The process inspector offers an optional **Rendered ink overlap** mode.
Select two distinct available process or spot plates. At each original
96 DPI raster coordinate the diagnostic classifies coverage as first
only, second only, both or neither, using the same inclusive minimum
raw ink sample on each plate. The initial minimum is one 8-bit step
(approximately 0.39%); other selectable thresholds are exact multiples
of that step. The four counts and percentages refer to the entire
sampled MediaBox, including print marks. The diagnostic palette is
unrelated to actual ink appearance. Unknown or unreadable plates cannot
be selected as evidence. The point readout continues to use the original
process/spot samples regardless of diagnostic mode or threshold.

The map observes final rendered co-coverage. It cannot infer individual
PDF object paint order, an ExtGState overprint operator, knockout groups,
trapping or registration correctness. A lack of overlap alone does not
prove knockout. A synthetic PDF regression includes the same cyan
background with magenta objects using explicit /OP, /op and /OPM
graphics states: the original cyan separation remains below the
overprinting object but disappears below the knockout object. This tests
the renderer on that controlled fixture, not every PDF transparency case.
The mode neither edits the PDF nor rerenders it with changed overprint
settings. Paired rendering with explicit alternate graphics states and
object-level overprint provenance remain separate future work.


### Offline explicit-overprint comparison

The existing unprivileged operator proof helper accepts the optional
`--compare-overprint` switch with its normal PDF, output directory, page,
digest, spot-count and TAC arguments. It requires a reviewed process-only
PDF (spot count zero and no rendered spot plates). Use a new private
output directory and the same reviewed PDF and embedded ICC SHA-256
values. Run only in the documented isolated, resource-limited offline
environment, never as root. The helper traverses PDF objects with
explicit resource and traversal limits and overrides existing explicit
overprint declarations in ExtGState resource dictionaries in a disposable
PDF copy. The original source is not rewritten. Unsupported/invalid
states, PostScript XObjects, unexpected spot plates, geometry mismatches
and oversized results are rejected.

Two independent separation renders produce original and modified CMYK
plates and relative ICC views, a grayscale maximum absolute channel
difference (black = unchanged), and a binary changed-sample mask (white
= changed). Every artifact is hash-bound in comparison-report.json with
original and alternate PDF hashes, ICC hash, physical page, renderer
versions, sampled counts and maximum raw channel deltas. Modified graphics
state count is document-wide, not a count of objects on the selected page.
One changed sample means at least one of the four rendered 8-bit process
channels differs. This is a counterfactual explicit-flag comparison, not
a comprehensive graphics-state interpreter, full knockout simulation,
object attribution or a production proof.

Select the twelve PNGs and comparison-report.json in **Import local
overprint comparison files** in the full-screen reviewed PDF preview.
The browser checks the fixed artifact set, geometry, hashes and reported
count consistency; only the matching reviewed PDF, ICC and page can
display the comparison. It does not recompute the reported delta counts.
The normal PDF remains downloadable unchanged; the comparison is
temporary, is never uploaded, and replaces the normal proof bundle in
memory. Changing pages returns to the ordinary view. The same two-pass mode can also be requested through the optional isolated
server proof route as described below.


### Optional on-demand server overprint comparison

For reviewed process-only PDFs, the full-screen preview offers **Generate
overprint comparison for this page**. This sends the exact reviewed PDF
once through the existing authenticated binary proof endpoint with the
optional fixed mode `overprint-comparison`. The usual proof mode remains
unchanged. Both the API and worker require `PRINT_PROOF_ENABLED=true`
and, independently, `PRINT_OVERPRINT_COMPARISON_ENABLED=true` before
the two-pass mode is permitted. With either flag missing the comparison
is unavailable; the normal PDF and local comparison import remain usable.
The worker uses the same fixed installed helper with the additional
`--compare-overprint` switch and the configured ICC digest allowlist.
Caller-supplied executable names and filesystem paths are not accepted.

One comparison may execute per worker process, in addition to the existing
shared worker capacity and per-owner quotas. The total subprocess deadline
remains 95 seconds (both rendering passes together), with the existing
110 second transport and 125 second viewer limits. Requests that cannot
finish within these limits fail instead of increasing the timeout or
retrying automatically. The 32 MiB PDF and 24 MiB response limits and
96 DPI / four million raster-pixel budget remain unchanged. No new
network permission, service privileges or storage persistence is required.
The normal proof threshold is not applied to comparison counts; the client
sends zero as an unused threshold placeholder in the common request format.
The helper rejects actual rendered spot plates even if the request declares
zero spots.

The worker validates the comparison report and hashes every fixed artifact
before encoding the bounded binary response. The client verifies the
comparison protocol, requested physical page and the existing import
contract before displaying it. The original delivery PDF is unchanged.
Navigation or cancellation discards a late result; an already admitted
server job may continue until its existing deadline. Do not enable the
new flag until coordinated API/worker/client and root-installed helper
updates have been verified on staging, including two-pass peak resource
use, timeouts, admission limits and the original-versus-alternate fixture.
The comparison remains a diagnostic explicit-flag override, not a complete
overprint/knockout or transparency interpreter, contract proof or PDF/X
validation.


### Structural overprint paint-instruction trace

New comparison reports may carry optional paintTrace evidence from the
original selected page. The isolated helper follows q/Q, gs (including
the OP fallback for nonstroking state when op is absent), OPM, Tr, path
painting, text-showing instructions and nested invoked Form XObjects.
It records the first 100 paint instructions for which at least one
applicable fill/stroke overprint flag is enabled, and counts applicable
enabled and disabled paint instructions and overprint state applications.
A resource declaration not invoked by gs is not counted as an
application. Reused forms are traced per invocation with inherited state.
Instruction paths are one-based ordinal sequences, not PDF object IDs,
coordinates or visible object bounds. No text, arbitrary operands or
resource labels are returned.

The scan is bounded to 100,000 instructions, 12 nested form levels,
64 graphics-state stack entries and 8 MiB cumulative decoded content
(after decoding, within the existing sandbox/process limits). Recursive
forms, malformed graphics-state stacks or parser/budget failures yield
unavailable trace evidence rather than misleading zero counts. The
existing comparison can still provide valid raster evidence. Images and
shading are counted separately as untracked operations; pattern paint,
Type 3 glyph internals, clipping, transparency groups, annotations and
actual visible-pixel attribution are outside this pilot. An enabled
paint flag is not evidence that an object changed a particular pixel.
The counts refer to instructions, not glyphs or logical layout objects.

The report schema and browser importer validate the optional trace
independently; older reports still import. Expand Paint instruction
diagnostics in the comparison viewer to inspect the state summary and
ordinal records. This does not change the PDF or its delivery package
and adds no new endpoint or permission.


### Conservative vector fill location

Active fill-only path instructions may additionally carry a normalized
fillHull [left, top, right, bottom] on the original selected page.
The helper accumulates transformed path vertices and Bezier control
points, tracks cm concatenation and q/Q restoration, and applies
nested Form matrices at each invocation. The rectangle contains the
control-point hull, not the exact Bezier extrema or painted pixels.
Only nondegenerate hulls entirely within a supported origin-zero,
unrotated, default-user-unit MediaBox receive a location. Unsupported
geometry leaves the structural finding intact with no location.
Stroke extent, text glyph geometry, clipping, Form BBox clipping,
transparency and pattern contents are not inferred. In particular a
marked fill may be clipped, invisible or subsequently overpainted.

The report schema and browser independently check optional locations:
four finite ordered coordinates in [0,1] and only a supported active
fill-only vector record. Existing reports without locations still work.
In Paint instruction diagnostics, Locate toggles the selected
instruction's outline, and Show all available fill hulls enables the
available marks for the listed instructions. The outlines scale with
the comparison raster and remain diagnostic across image modes. They
are not written to the PDF and do not attribute changed pixels to an
object. The list retains the existing first-100 active instruction
limit, so the count refers only to the listed records.


### Optional preconversion source RGB gamut alarms

Set `PRINT_SOURCE_GAMUT_ENABLED=true` in the isolated PDF worker
environment only after deploying the updated preparation and proof
helper together and verifying the system LittleCMS 2 library
(`liblcms2.so.2`). The flag defaults to off. This is an advisory stage,
not a PDF/X gate, and it does not modify the source or final PDF. It
runs at most 15 seconds when sufficient conversion deadline remains.
An old/missing helper, library/profile error, or insufficient time is
reported as unavailable, never as a successful no-warning result.

The existing preparation traversal collects up to 256 distinct explicit
unmapped DeviceRGB declarations, rounded to 16-bit channel values,
before Ghostscript conversion. It excludes custom ink substitutions,
preserved black and resource-level DefaultRGB overrides, and counts
eligible declarations omitted at the palette limit. Counts describe
declarations encountered in the preparation traversal (including
resources), not visible occurrences, painted area or every use of a
reused form. Images, shadings, patterns, other color spaces and implicit
colors are not a complete census. No pixel-level or spatial gamut
warning is provided by this feature.

The helper uses LittleCMS's actual relative-colorimetric soft-proof
gamut-check transform from an assumed sRGB source through the selected
approved CMYK printer profile. Two different alarm sentinels in a
private LittleCMS context distinguish alarms from real output colors
which happen to equal one sentinel. The result is a profile/engine-
specific gamut alarm, not a proof of absolute physical gamut membership
or the exact colors produced by Ghostscript's selected rendering intent.
It does not evaluate printer-specific spot inks or monitor calibration.
The source PDF and ICC hashes, engine version, intent, counts and
16-bit source colors are retained in the JSON report and validated by
both worker and client. The private palette intermediate is not
returned as unvalidated evidence. The review displays flagged colors
first with explicit text, and retains exact 16-bit values alongside
approximate screen swatches. Existing reports without the optional
field remain supported.

Before production activation, verify the helper and approved profiles
on staging, including the synthetic saturated/neutral palette fixture,
source palette extraction, deadline behavior and resource use. This
does not add an external network connection, endpoint, or root runtime.


### Bounded source image gamut sampling

The optional source gamut stage also inspects RGB Image XObject
resource references in the original preconversion PDF. It visits page
resources and nested Forms; the records are not a census of visible
placements. A reused or unpainted resource may be listed, and inline
images, patterns, shading and annotation appearances are not scanned.
Page numbers refer to the original source PDF. Resource ordinals are
diagnostic references, not PDF object IDs or positions on a page.

The supported pilot accepts unmasked, eight-bit DeviceRGB (assumed
sRGB, without DefaultRGB override) or ICCBased RGB images with a
readable three-channel embedded ICC profile and no custom Range.
Unfiltered and single Flate streams without DecodeParms, and
unambiguous RGB JPEG/DCT streams without DecodeParms, are supported.
PNG predictor streams, other color spaces, custom Decode arrays,
alpha/masks, unusual filters and unsupported profiles are skipped.
PDF color-space declarations determine the source profile; JPEG
metadata is not substituted for them. The embedded ICC is used
directly as the LittleCMS input profile and its SHA-256 is recorded.
The destination remains the approved CMYK printer profile, with the
same relative-colorimetric two-sentinel gamut-alarm transform.

For each eligible image, at most 256 evenly spaced original pixel
samples are evaluated, without averaging or resizing; small images
are sampled in full. Limits: 32 sampled references, 128 examined
references, four million pixels per image, eight million pixels
charged across attempted decodes, 512 resource visits, 12 form levels
and a six-second cooperative scan budget inside the existing
15-second hard stage timeout. Raw Flate output is bounded directly.
Skipped counts and truncation are explicit, and structural failures
may report unavailable. Neither a zero-alarm sample nor an empty
record list proves that all source images are printable.

The press review displays source page, reference ordinal, dimensions,
assumed or embedded profile, sample and alarm counts and the ratio
among samples. It does not claim percentage of visible page or image
area. Evidence is included in the hash-bound source gamut JSON report;
older palette-only reports remain usable. No change to the original
source, delivery PDF or API is required, and the same opt-in worker
flag applies. Verify the updated helper and actual RGB/JPEG/ICCBased
fixtures in CI and staging before enabling in production.


### Optional selected-source-page composite gamut map

A separate worker opt-in, `PRINT_SOURCE_GAMUT_MAP_ENABLED=true`,
enables the selected source page map after the updated helper and worker
are deployed and qualified together. It is independent of the source
palette/image flag. The helper renders the original preconversion
PDF's requested MediaBox page in composite sRGB at 36 DPI using the
explicit sRGB input/default and output profile, with annotation
display disabled. The original source SHA-256 and approved printer
ICC SHA-256 must match. Every rendered RGB pixel is classified by
the existing relative-colorimetric LittleCMS two-sentinel gamut
check; exact RGB colors are deduplicated only to avoid redundant
native transformations, not sampled or averaged.

The pilot is limited to 262144 pixels (at most 512 by 512), a
bounded source geometry with default user units, 8-second
Ghostscript render and 15-second hard helper deadline, and runs
only when the conversion deadline has sufficient reserve. Larger
pages, unsupported geometry, renderer diagnostics, missing tools
and other failures produce unavailable evidence, not an all-clear
mask. Existing PDF conversion and PDF/X validation are unchanged.
The two diagnostic stages each observe their existing deadline
reserve; no automatic multi-page scan is performed.

The result contains raw RGB bytes and a packed binary alarm mask,
with exact geometry, alarm count, renderer/engine identity and
SHA-256 hashes. The worker and browser validate the byte lengths,
canonical base64, both payload digests, bit padding and alarm count.
The review offers source RGB, colored alarm overlay and binary mask
views. These are separate from the final press PDF: source page
geometry may differ because of subsequent marks and preparation.
The temporary raster and mask bytes are not retained in the delivery
archive or print-report.json; only diagnostic metadata and hashes
remain. This is not a full resolution image/source-color census,
a gamut analysis of original ICCBased/spot color coordinates, a
contract proof or a guarantee of printable color. The composite
conversion can obscure colors before testing; low-resolution
rasterization can miss small features. The alarm color is purely
a diagnostic indicator. Qualify actual profile behavior, resource
consumption and the synthetic red/gray page fixture in CI and
staging before enabling the feature.


### Selecting the source page for gamut diagnostics

Before preparing the print preview, select a physical source PDF page
from 1 through 2000. The optional sourceGamutPage field is a transient
request option, not a publication style, printer instruction or saved
manuscript setting. An omitted field defaults to page 1, preserving the
older request format. Both API and worker validate the integer and the
worker requires the returned report's page to match the request. The
browser also rejects a mismatched page. The source helper checks actual
page existence; an out-of-document page yields unavailable evidence
without substituting another page or failing ordinary PDF conversion.

The map remains independently opt-in via PRINT_SOURCE_GAMUT_MAP_ENABLED.
Only one page is analyzed per preparation. The page selector is disabled
during preparation and review. To inspect another page, close the current
preview, select a source page and prepare a new preview. This deliberately
regenerates the full press preview; the previous reviewed artifact is
discarded, not silently replaced or treated as identical. There is no
persistent source-PDF cache or new data-retention policy. Fast on-demand
navigation of the same retained source artifact would need a separate
bounded, authenticated, expiring source-artifact design. All existing
rendering, admission, payload, ICC and time limits remain unchanged.


### Offline monitor ICC-tagged proof

The full-screen proof viewer now supports a local RGB display-class ICC
profile and a separate operator-generated monitor proof bundle. The local import is
an offline option with no upload, account storage. An independently enabled automatic option and explicit local preference are described below. Profile
selection lasts for the reviewed PDF session. It does not configure or
detect the operating system's display profile.

Run the existing isolated, unprivileged proof helper with the usual
PDF, new output directory, page, reviewed PDF and printer ICC SHA-256,
spot count zero and TAC arguments, plus:

```sh
--monitor-proof --monitor-icc /path/to/display.icc --monitor-icc-sha256 <approved-display-profile-sha256>
```

The operator must provide the actual display profile and verify its
provenance and calibration independently. The helper validates the
RGB monitor-class header, profile length, tag extents and actual
LittleCMS transform construction. The maximum profile size is 8 MiB.
It renders the reviewed PDF's CMYK separations using the existing
96 DPI / four million pixel and child resource budgets. Declared or
rendered spot plates are rejected. The helper transforms reconstructed
CMYK with the embedded printer profile into the selected display RGB
profile using relative and absolute colorimetric intents, embedding
the exact destination profile in each PNG. The absolute intent is a
profile-based paper-color simulation, not an instrument-measured paper
or black-level match. No independent calibration or ambient-light
measurement is performed.

Select the same ICC/ICM file in Monitor ICC proof (local), then import
monitor-relative.png, monitor-absolute.png and monitor-report.json.
The browser checks structural ICC bounds, the reviewed PDF/ICC and
monitor ICC hashes, fixed files, page, geometry, image digests and
bounded decompression of each PNG iCCP chunk against the selected
profile bytes. These checks do not prove renderer authenticity or
full ICC validity. Tagged images are displayed as images, not written
as raw device RGB to a canvas. Normal browser/OS color management
remains in effect; the browser may transform the image to a different
actual display profile. Do not interpret that as direct monitor drive
or a certified soft proof. The tagged PNG can be downloaded for use
in a separately calibrated color-managed application. None of the
monitor bundle changes the delivery PDF or ZIP. The normal CMYK
and sRGB proof workflows remain available.

Qualify the monitor profile, image display pipeline and actual
instrument-measured calibration before any contract-proof claim.
Local display preferences are described below.


### Optional automatic monitor ICC proof

The existing authenticated binary press-proof API and isolated worker
also accept an explicit monitor-proof mode. Enable both
`PRINT_PROOF_ENABLED=true` and `PRINT_MONITOR_PROOF_ENABLED=true` in the
API and worker environments after deploying matching code and the
updated root-installed helper. The monitor option defaults off. The
user selects a local monitor ICC/ICM file first; selecting it does not
upload anything. Only the clearly labelled generation action sends the
exact reviewed PDF and selected ICC profile for temporary processing.

The existing length-prefixed JSON request adds mode monitor-proof,
monitorIccBytes and monitorIccSha256, followed by the reviewed PDF bytes
and exactly the specified number of trailing ICC bytes. The API and
worker validate both SHA-256 digests and framing. The combined binary
payload retains the existing 32 MiB limit, plus metadata framing; the
ICC itself is at most 8 MiB. Spot inks are excluded, and the printer ICC
must match the administrator's approved digest. The worker writes fixed
private temporary filenames and invokes the existing fixed helper, which
validates the display profile and performs the native ICC transforms.
No caller-supplied filesystem paths or executables are accepted. One
monitor job per worker process is permitted under the existing shared
and per-owner quotas. Existing 95-second subprocess, 110-second
transport, 125-second client and 24 MiB response limits are unchanged.

The worker validates the manifest against the request and hashes both
fixed PNG artifacts before returning the binary bundle. The browser
reuses the local importer to verify the selected profile, exact
embedded ICC bytes, page, geometry and image digests. The profile and
reviewed PDF are not intentionally retained on the server after the
job; the private working directory is removed in finally. No account
profile or delivery package is modified. Cancellation or navigation
discards the client result; an admitted server job can run to its
deadline. The local import remains available when the server refuses
the request. Do not treat the browser display as a verified calibration,
direct device RGB output or certified contract proof. Verify actual
sandbox execution, resource use, cleanup and security gates in staging
before activation.


### Remembering a monitor profile locally

A profile selected in the monitor proof panel is session-only until the
user explicitly chooses Remember monitor profile on this device. The
setting stores one versioned ICC byte record (maximum 8 MiB) and its
SHA-256 in a dedicated IndexedDB database, separate from manuscripts,
account settings and exported packages. A new review restores it after
revalidating the stored bytes, profile structure and digest. Selecting
or restoring a profile does not make a network request. A new explicit
save replaces the old record only after the transaction commits.

This preference is scoped to the current browser origin/storage
partition or app WebView installation, not a physical monitor serial
number or a synchronized user account. Accounts sharing the same
browser storage share the setting. Check the selected profile when
switching displays. No original filename, device identifier, account
identifier, proof image or PDF is saved in this database. Normal
browser/OS color management and the existing explicit server generation
permission remain unchanged.

Remove monitor profile and proof clears the current session selection.
Delete saved monitor profile explicitly removes the persistent record
and clears the current selection after successful transaction commit.
It is available even when restoration fails. Storage denied, unavailable,
corrupt or quota-limited states are shown as errors; the session-only
workflow remains available. Clearing site/app storage also removes the
preference. Concurrent tabs may retain their current session selection
until a new review; this is not cross-tab live synchronization. Browser
storage is not an operating-system credential vault or calibration
certificate. No automatic hardware detection or server-side profile
persistence is introduced.


### Optional fast source gamut page navigation

In addition to the original single-page preparation workflow, the user
can explicitly enable Keep source temporarily for fast gamut page checks
before preparing a press preview. Administrators must enable
`PRINT_PROOF_ENABLED=true`, `PRINT_SOURCE_GAMUT_MAP_ENABLED=true` and
`PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED=true` in the API and worker
environments (the navigation flag defaults off). The transient
retainGamutSource request option is not a saved publication setting.
With matching flags, the worker may return the exact original
preconversion PDF as a separate base64 response field, never in the
report. The source must be at most 16 MiB and the combined response
must fit the existing 96 MiB transport ceiling. Otherwise it is
omitted; the ordinary press conversion and single-page preview still
work. This is intentionally not an unbounded large-issue cache.

The client checks the source PDF header, size and SHA-256 against the
reviewed report and retains the Blob only in active review memory.
It does not write it into IndexedDB, localStorage, the manuscript,
the delivery ZIP or a server-side persistent cache. Closing or
invalidating the review releases the source reference and aborts
the active navigation request. No long-lived server handle or new
data-retention policy is introduced.

Inspect source page sends the exact retained source again through
the authenticated raw press-proof route using the fixed
source-gamut-map mode. For this mode pdfSha256 denotes the source
PDF hash, not the final press PDF hash; pageCount is the fixed
request ceiling of 2000, not an asserted source document page count.
The isolated helper checks the actual page existence. Threshold and
spotCount are zero placeholders, not assertions about the source's
color spaces. The mode uses only a server-configured approved
printer ICC whose exact bytes are checked against the requested
hash. It runs the existing 36 DPI source map helper directly, not
Vivliostyle, the full press conversion or PDF/X validation.
One source map job per worker process is permitted under the
existing shared/per-owner quotas, with 15-second helper timeout,
30-second browser deadline and 1200 KiB map response limit. The
worker's private temporary directory is removed in finally.

The map is validated against the requested source hash, ICC hash,
page, geometry, payload digests, bit padding and exact alarm count
on both server and client. Later maps remain temporary review
diagnostics and do not replace the original accepted report or
delivery bytes. If retention is unavailable, the original workflow
of choosing a source page before preparing a new preview remains
available. Cancellation discards client results; an admitted server
job can run until its deadline. Source PDF bytes are transmitted
again per explicit request; no full document regeneration occurs.
This is not a calibrated or certified proof. Verify actual large
document transport, memory use, cleanup and security gates in
staging before activation.

### Production operator observation — 2026-12-03

Following [#1183](https://github.com/open-manuscript-initiative/open-manuscript-studio/pull/1183), an operator exercised automatic monitor ICC proof in the hosted Studio using Chrome on Android and an eight-page press PDF (page 1). The screenshot shows successful local profile validation and remembered profile, a rendered relative-colorimetric monitor preview, a rendering-intent selector and a profile-embedded PNG download link. The operator confirmed success after remediation. The selected ICC was a standard reference profile, not a measured calibration of that device.

The initial failure was resolved by installing the missing fixed `omi-press-proof` launcher and reviewed Python helper into the existing pinned preflight environment, enabling both proof flags for the API and worker, restarting the API and synchronizing the isolated worker's nine compiled modules (four had drifted). The activation reported 9/9 matching modules and a successful render/import smoke. See [worker deployment](server/pdf-worker-module-deployment.md).

This is operator-reported functional acceptance of one browser workflow, not an independently reproduced test or exact-build release receipt. Absolute-colorimetric visual comparison, downloaded PNG inspection, measured physical display accuracy, representative color-rich and long-document testing, and complete independent PDF/X conformance remain open. The screenshot reports successful structural PDF/X-4 checks and that full independent PDF/X validation was not run. No contract-proof or release approval claim is made.
