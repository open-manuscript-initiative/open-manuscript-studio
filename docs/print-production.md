# Press PDF output and ink management

The publication profile's export panel includes a separate **Press output and
inks** section, also available from the publication editor’s export ribbon. Settings are saved in `PublicationStyle.printProduction`, travel
with OMI documents/templates and survive publisher-profile JSON export/import.
Ordinary and interactive PDF exports retain their existing behavior.

## Preview and final acceptance

Page dimensions and press settings are local drafts while editing the press
panel. **Prepare print preview** renders the actual ICC-converted PDF and shows
it with the structural inspection, independent-validation status, page count,
page sizes/bleed, embedded-font count, retained spot plates and package contents.
The full print report is expandable. The PDF can be opened or downloaded for
inspection if the platform cannot display it inside the panel. This remains a
screen preview, not an ICC soft proof or printer approval.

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

The ZIP contains `publication.pdf`, `print-report.json` and delivery notes. The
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
4. Ghostscript converts images and remaining colors using the selected CMYK ICC
   profile, retains separations and embeds fonts. PDF/X-1a flattens transparency;
   PDF/X-4 permits live transparency. No image downsampling is requested.
5. The PDF/X-1 ArtBox behavior of Ghostscript 10.x is normalized to the prepared
   TrimBox/BleedBox after checking equal page count, size and rotation. The final
   PDF is parsed again: ICC bytes and identity, PDF/X declaration, fonts, page
   boxes and active annotations are checked. Conversion fails on failed checks.

## Inks and limits

Each swatch maps one exact six-digit RGB vector color to explicit CMYK values
or a named full-tone spot ink. Names and source RGB selectors must be unique.
Spot names `All`, `None`, `Cyan`, `Magenta`, `Yellow`, `Black` are reserved. Spot
alternate colors are user supplied, not a licensed Pantone library or measured
spectral ink definition. Matching allows PDF numeric rounding of 0.00002 in a
normalized RGB component. DeviceRGB `rg/RG` and `cs/sc[n]` operators are supported,
including nested Form XObjects. ICC-based source spaces are not treated as sRGB.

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

## Worker installation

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
7.2.0 to its PyPI wheel SHA-256. It builds in a private `/var/tmp` directory and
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
on the worker host. For example Debian 13 provides `ghostscript python3-pypdf`.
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
