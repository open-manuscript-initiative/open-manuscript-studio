# Studio PDF processing on a workstation

The workspace print preview runs inside the browser. Open **Workspace → Print preview** to read the first page, navigate, prepare all pages and use the system print dialog to print or save a PDF. No processing module or account on a render server is needed for this path.

For automatic PDF downloads, OJS/OMP transfers with reviewed physical page ranges, or a PDF/X press package, download **workstation.mjs** from Studio's **PDF processing** dialog. Run it on the computer that opens Studio. Use Node.js 24 and the tools for the operations you need.

| Operation | Local tools |
| --- | --- |
| Render a PDF for download or transfer | Vivliostyle CLI 11.0.4 and Chromium |
| Inspect and extract issue pages | qpdf and Poppler (pdftotext) |
| Validate JATS 1.4 Article Authoring XML | libxml2-wasm 0.7.2 and @jats4r/dtds 0.0.10 |
| Validate EPUB locally before export | Java and EPUBCheck 5.3.0 |
| Produce PDF/X and press proofs | The Studio press toolchain, including Ghostscript 10, Python with pypdf 5 or newer, and the configured ICC output profile |

Install the pinned CLI in a local directory, then run the downloaded module from that directory. With npm:

```sh
npm install --prefix . @vivliostyle/cli@11.0.4
node workstation.mjs https://studio.openmanuscript.org
```

Use the origin shown in the Studio dialog for your installation. Set `VIVLIOSTYLE_EXECUTABLE_BROWSER` to an installed supported Chromium executable if the CLI has no browser. The processor also accepts the existing Vivliostyle, ICC and press validation environment settings. See [press configuration](https://github.com/open-manuscript-initiative/open-manuscript-studio/blob/main/docs/server/pdf-worker-environment.md).

For optional local JATS validation install the exact versions next to the downloaded module:

```sh
npm install --prefix . --save-exact libxml2-wasm@0.7.2 @jats4r/dtds@0.0.10
```

For local EPUB preflight, install the complete EPUBCheck 5.3.0 distribution and
a compatible Java runtime. Set `EPUBCHECK_JAR` to the absolute path of its JAR
before starting the workstation. If Java is not on PATH, set
`EPUBCHECK_JAVA_BIN` to its absolute executable path.

See [LCC-05 local validation](https://github.com/open-manuscript-initiative/open-manuscript-studio/blob/main/docs/architecture/local-publication-validation.md)
for limits, exact artifact receipts and the distinction from receiving-server
publication gates.

Enter the session pairing code printed in the terminal. The processor binds to 127.0.0.1:43871, accepts only the configured Studio origin and processes one job at a time. If the browser requests local network access, allow it for your Studio origin. Closing the terminal ends the session. A connection or rendering failure never retries against the Studio server. The server is available as an explicit choice for installations that provide it.

## LCC-02: one processing destination for a reviewed issue

Studio captures the selected processing destination before generating the full
issue/volume PDF. Physical-page inspection and every approved article/chapter
slice use that same in-memory processing session. The source PDF is not
rendered again for individual articles. If the user changes or re-pairs the
processor, or changes the Studio API origin, the previous processing session
cannot submit another request; prepare and review a new range plan. In
particular, changing from the workstation to Studio server cannot upload the
previous local issue PDF as a side effect of extracting its pages.

The client checks the PDF media type, signature and 96 MiB size limit on
rendered and extracted artifacts; page evidence is limited to 16 MiB and must
contain a consistent physical page count (1–2000) and string entries. This
is a transport sanity check, not independent PDF or PDF/X conformance.
The existing worker verifies physical slice counts using qpdf. Build and
derivation manifests retain artifact and parent PDF digests; processor
credentials remain in memory and are not written into the manifests.

Automated browser regressions use controlled processor responses to check
the complete issue-to-slice transport, explicit selection changes, exact
parent PDF bytes, malformed output and zero remote processing calls.
Actual renderer/qpdf/Poppler and platform acceptance remain separate.

The review and transfer steps still use Studio's existing publication workflow. Page ranges and PDF hashes refer to the finished PDF. Only final publication artifacts go through the existing transfer process. PDF/X validation status and optional press functionality depend on the workstation's tools, profile and validation settings.

## Magyarul

A **Munkaterület → Nyomtatási előnézet** a böngészőben tördel. Az összes oldal előkészítése után a nyomtatási párbeszédablakban PDF-ként is menthető a lapszám.

A közvetlen PDF-letöltéshez, az OJS/OMP-átadáshoz és a nyomdai csomaghoz töltsd le a **workstation.mjs** fájlt a **PDF-feldolgozás** ablakból. Az asztali gépen indítsd el Node.js 24-gyel, a fenti paranccsal és a saját Studio-példányod címével. A terminálban kapott munkamenetkódot másold be a Stúdióba. A lapszám oldalainak kivágásához a helyi gépen qpdf és Poppler szükséges. A nyomdai PDF/X-hez a helyi gép ICC-profilját és nyomdai eszközeit kell beállítani. A böngészős előnézethez ezek telepítése elhagyható.

## LCC-08: explicit dependency inventory and installation recipe

In the processing dialog, download the **Exact npm dependency recipe**
(`package.json`) alongside `workstation.mjs` into a trusted new directory.
The recipe pins the three direct npm dependencies required for the local
renderer and JATS checks. It is not a distributable runtime or a complete
SBOM. Generate and review the transitive lockfile and its licenses on the
target platform before installing. An example operator-controlled sequence:

```sh
npm install --package-lock-only --ignore-scripts
# Review the resolved lockfile, licenses, integrity entries and install scripts.
# Only after approval:
npm ci
```

Install any Chromium and native CLI dependencies required by the selected
workflow separately. No dependency installation or tool updates are triggered
by the Studio app. Keep the approved lockfile and executable digests with
the local installation.

After pairing (or entering a session code), choose **Check local
dependencies**. The authenticated loopback agent checks qpdf and Poppler CLI
presence, the exact Vivliostyle CLI version, exact JATS package versions and the
configured EPUBCheck CLI version. The report uses fixed states only, and
includes the Node major-version compatibility result. There are no manuscript
bytes, provider credentials, local paths, raw process logs or remote requests
in the report. An older processor may not implement this optional endpoint;
ordinary pairing remains backward compatible. A busy agent rejects discovery
rather than running it concurrently with a document job.

The report is an advisory prerequisite check, not an actual render or
publication validation. In particular it cannot establish Chromium launch,
font fidelity, JATS DTD execution, exact ICC/profile integrity or PDF/X
conformance. Press conversion and proofs are explicitly not checked yet.
Failures do not switch the selected processor or authorize remote work.

### Redistribution / signed updates (open)

Do not redistribute the operator-installed runtime or npm/native dependency
tree solely on the basis of these direct version pins. Review the exact
transitive package lock, all license notices, Node/Chromium distribution
terms, qpdf/Poppler, Ghostscript, Python libraries, EPUBCheck/Java and ICC
profile redistribution conditions separately for each platform. Require a
signed artifact manifest with hashes and approved license evidence, install
and rollback verification, and the existing signed application release gate.
This increment does not publish or sign an additional dependency binary.
