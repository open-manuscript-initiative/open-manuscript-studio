# Vivliostyle PDF artifacts

Studio paginates the workspace print preview on the reader's device. The sandboxed viewer receives the self-contained print document through a private message port, lays out pages on demand, and completes pagination before printing. Saving from the system print dialog needs no PDF service.

## LCC-01 — Local preview lifecycle

The preview operates on the immutable self-contained HTML snapshot prepared when
the dialog opens. Opening the preview starts on-demand pagination; preparing all
pages starts a new isolated sandbox and a new private message channel. It does
not reuse readiness events or page counts from the on-demand pass. During full
pagination, printing and navigation are disabled until the new viewer reports
completion and a positive physical-page count. The current/total page indicator
then describes the locally paginated snapshot.

The iframe load and private-channel handshake each have a 15-second deadline.
The first-page rendering deadline is 90 seconds; full pagination has a separate
180-second deadline. Errors, invalid state messages and timeouts close the port,
discard the failed iframe and disable output. The operator can retry locally,
cancel full pagination to return to the on-demand preview, or close the dialog.
No path automatically invokes the remote PDF processor. An iframe reload is
treated as a failed attempt instead of inheriting stale output readiness.

The sandbox retains its opaque origin and network-denying resource policy.
Only the dedicated message port carries the HTML and viewer state. The browser
print path is not a PDF/X or byte-identical cross-platform output guarantee:
font availability and browser/WebView print capabilities differ. The exact
publication artifact and independent print validation remain separate LCC-02/03
acceptance tasks.

LCC-01 automated acceptance extends the real long-issue preview regression with
the complete physical-page count, page navigation and exact opening DOI links.
A controlled sandbox regression checks that cancelling and retrying an incomplete
or failed full-pagination attempt cannot enable printing or send the manuscript
to a remote renderer. Physical-device testing, image-rich/multilingual reference
artifacts and repeatable cross-platform pagination evidence remain release
acceptance tasks under #1391.

For byte-exact publication builds, the operator chooses a paired local workstation or the configured Studio server. The downloaded workstation module supports PDF, press conversion, proofing, page inspection and slicing. The existing OJS/OMP integration transfers the resulting artifacts. See [Workstation PDF processing](../../local-typesetter/workstation.md).

This is the second publication-output step built on the reproducible
publication-build foundation:

1. publication build provenance;
2. JATS 1.4 Article Authoring DTD validation;
3. **Vivliostyle PDF artifacts**;
4. **HTML/JATS/PDF build sidecars**;
5. broader conformance and release gates.

The authoritative source remains the committed OMI manuscript. PDF is a derived
publication artifact.

## LCC-10a — Continue printing in an open browser tab after a disconnect

Open the workspace print preview while connected. Once the first page appears
in a supported browser, **Prepare all pages for printing** and **Print / Save
as PDF** can run in that tab without another viewer download. You can also
close the preview, edit the manuscript and reopen the preview using the
already loaded application modules, language patterns and local assets.

The build emits one self-contained viewer alongside the installed app's static
viewer. Its filename identifies the exact SHA-256 of the entire file. The
browser makes a same-origin GET without credentials, redirects or referrer,
limits the response to the size recorded at build time (at most 2 MiB), and
checks the length and SHA-256 before creating the frame. An interrupted,
oversized or mismatched response enables an explicit local retry. Closing a
pending preview cancels its download. A new build selects a new file whenever
the viewer program or template changes.

Print preparation embeds the checked original image for both ordinary figures
and the SVG backgrounds behind text labels. It counts every use against the
output size limit before encoding, reads each referenced asset once and
rejects missing or changed artwork. Ordinary hyperlinks remain untouched.

The tab keeps only the verified viewer program in memory. This works on
shared devices without saving manuscript data, rendering results or session
credentials in a new persistent cache. Each attempt starts in a fresh opaque
sandbox with one allowed script identified by its hash. The document travels
over the private port after the handshake. Reopening the dialog regenerates
the source and reevaluates the publication style and fonts.

Installed apps use the packaged static viewer. Browsers without Web Crypto
or iframe `srcdoc` use the static viewer too. Some hosts restrict scripts in
embedded documents. If the embedded viewer loads but cannot connect within
1.5 seconds while online, Studio tries the static sandbox before sending any
manuscript. That path can require connectivity for each new frame. No failure
selects a remote processing service.

This covers a running tab. The browser
regressions exercise a disconnect after the first page of a complete issue,
footnote and DOI placement, a change of title and typography, cancellation,
host restrictions and recovery from a missing or damaged program.

## LCC-10b — Print a local file after restarting offline

1. While online, open **Workspace → Print preview → Offline printing** and
   choose **Enable**. Wait for the ready message. Use a secure browser context
   with service workers and Cache Storage available.
2. Save the publication separately. Use the complete `.omi` package for a
   publication with images. Include the layout style in the document if the
   preview must use your publication settings.
3. After closing the browser, visit the Studio home page in the same profile.
   When the origin is unreachable, choose **Open OMI file**. You can also use
   **Open local file** in the online preview to try the reader before leaving.
4. Choose **Prepare all pages for printing** and then **Print / Save as PDF**.
   Close the file after use. To discard the program, select **Remove** in the
   online preview. After storage eviction or corruption, use **Update** while
   online and wait for confirmation.

The browser stores one build-specific program with the OMI validators,
hyphenation dictionaries and isolated typesetter. The installer fetches this
static HTML without credentials, redirects or a referrer. The build limits
it to 8 MiB. Installation and every launch verify the decoded byte count and
SHA-256. The service worker activates a new version only after successful
installation. It cleans up only its own obsolete versions within this scope.
An existing worker from another application blocks installation.

The worker serves the dedicated reader URL and uses the network first for
the exact Studio home and `index.html` navigations. HTTP responses, including
authentication failures, pass through. Query strings, API calls, handoffs
and other routes never select the reader. Studio never caches an online
navigation response in this program cache.

The reader is read-only and separate from account sign-in, session recovery,
editing and PDF/X production. It accepts a verified `.omi` package up to
64 MiB or a portable `.omi.json` working manuscript up to 16 MiB. It uses
the selected file's assets and profile, with an explicit default-style notice
when no style is embedded. Device fonts still affect pagination. Closing the
file or leaving the page discards the preview. The reader never writes the
file to browser storage or looks up missing artwork in another user's session.

The Chromium restart test closes the original process and stops the origin
before opening the same profile again. It checks both formats, damaged input,
storage isolation and URL exclusions. The installation test modifies a cached
byte, checks refusal and repair, then verifies unrelated caches survive removal.

## Rendering pipeline

The Studio client:

1. creates an export checkpoint;
2. renders the selected publication or neutral editorial view as semantic HTML;
3. inlines referenced manuscript assets as data URLs;
4. sends the self-contained HTML to the selected processor;
5. receives the generated PDF bytes;
6. saves the PDF through the normal browser or native-app file delivery path.

The API executes Vivliostyle CLI as a separate process in an isolated temporary
directory. The renderer version is pinned to **11.0.4**. Its identifier and
version are returned in response headers and are recorded in the exported
publication-build sidecar.

## Optional server processing

Vivliostyle CLI is deliberately not linked into the Studio npm dependency
graph. Install the pinned renderer on the processing machine:

```bash
npm install --global @vivliostyle/cli@11.0.4
vivliostyle --version
```

The service account that runs `omi-studio-api.service` must be able to execute
that binary and the browser used by Vivliostyle.

Supported environment variables:

```text
VIVLIOSTYLE_BIN=vivliostyle
VIVLIOSTYLE_EXECUTABLE_BROWSER=/path/to/chrome-or-chromium   # optional
VIVLIOSTYLE_TIMEOUT_SECONDS=180
```

If `VIVLIOSTYLE_EXECUTABLE_BROWSER` is omitted, Vivliostyle uses its configured
browser discovery/runtime behavior. Studio refuses a renderer version other
than 11.0.4 so artifact provenance does not silently change after a host update.

CI installs the full Chromium distribution pinned by the Playwright lockfile
and passes its executable explicitly to Vivliostyle. The browser is launched
and closed once with the renderer's filtered environment before the PDF gates;
its path and version appear in the setup log. Both CI and readiness use this
setup rather than the hosted runner's independently updated system Chrome.
The real footnote and page-style PDF assertions still run without retries.

## Security boundary

The PDF endpoint requires a normal authenticated Studio session and is marked
`Cache-Control: no-store`.

The renderer accepts only self-contained HTML. It rejects:

- scripts, frames, embedded objects, forms, base elements and external link
  resources;
- CSS `@import`;
- non-embedded `src`, `srcset`, `poster`, object `data`, SVG
  `xlink:href` and CSS `url(...)` resources;
- oversized HTML and oversized generated PDFs.

External `<a href>` links remain permitted for the interactive PDF variant.
They are PDF link annotations, not render-time subresource requests.

The child process is started without a shell and receives only fixed
Vivliostyle arguments plus server-controlled paths. Temporary source and output
files are removed after every render.

## Output modes

The existing two independent PDF choices remain intact:

- **content**: typeset publication or neutral editorial manuscript;
- **interaction**: print/archive PDF or interactive PDF.

Print/archive mode strips active hyperlinks. Interactive mode keeps scholarly
links such as citations, note targets, ORCID/ROR identifiers and normal web
links.

## Browser download reliability

The web UI prepares the PDF and the matching `.pdf.omi-build.json` sidecar
after the server render and provenance check, then displays **two explicit
download buttons**. Each click invokes a single browser download in a new user
gesture. This avoids silent suppression of two automatic downloads after an
asynchronous render, especially on Android browsers.

The document button must be used to save the PDF; the JSON is provenance
metadata and is **not** a substitute for the PDF. A browser click only requests
a download—it cannot prove the file reached disk. Native Studio builds retain
the platform save-dialog flow. No API, worker sandbox or output bytes change.

## Provenance sidecar

Every PDF artifact exported through the standard or live-publication workflow
is accompanied by `<filename>.omi-build.json`. The manifest records the
committed manuscript revision, state digest, publication-profile digest, exact
PDF digest, Studio build identity, Vivliostyle version and a SHA-256 digest of
the exact self-contained HTML sent to the renderer.

The renderer-input digest is important for live publication output because it
captures the final pagination source after style, publisher identity,
typesetting corrections, hyphenation and asset inlining have been applied.
