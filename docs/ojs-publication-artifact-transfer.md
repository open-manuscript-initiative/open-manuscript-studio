# OJS publication artifact transfer

Open Manuscript Studio can transfer a validated publication artifact to an
existing unpublished OJS 3.5 submission in the Production stage.

This is different from direct author submission. Direct submission creates a new
PKP submission through the native author API; publication artifact transfer is
an editorial production operation for an existing article.

## Requirements

- OJS 3.5.x;
- Open Manuscript Studio Integration for OJS **1.5.0.0 or newer**;
- an enabled per-user OJS connection in Studio;
- a personal OJS API key belonging to an editorial user;
- the target submission must be in Production and its current publication
  version must still be unpublished.

HTML transfer also requires the OJS HTML Article Galley plugin. JATS and PDF do
not depend on that reader plugin.

## Supported formats

Studio reads the destination capabilities before offering a transfer. The OJS
1.5 protocol can advertise:

- self-contained HTML;
- JATS XML;
- print PDF;
- interactive PDF.

The format list and size limits come from the destination plugin instead of
being assumed by Studio.

## Workflow

1. Open a standalone OMI study.
2. In Publication, choose the OJS connection and enter the existing OJS
   submission ID.
3. Inspect the destination. Studio reads the current unpublished publication
   version, accepted locales, eligible file genres, supported artifact formats
   and provenance requirements.
4. Choose a format, locale and file genre.
5. Build the artifact. Studio checkpoints the current manuscript first.
6. Review the artifact filename, size, publication-build ID and SHA-256 digest.
   HTML receives an isolated preview; JATS can be inspected as XML.
7. Confirm the exact target and artifact.
8. Studio transfers the exact artifact bytes together with the full
   `omi-publication-build@0.1.0` manifest.

OJS rechecks editorial authorization and current publication state immediately
before persistence. The transferred galley remains **unapproved and
unpublished**. Native OJS editorial review and publication remain mandatory.

## Validation before transfer

The client uses the same publication pipeline as normal export.

For JATS this means:

- OMI renderer diagnostics;
- semantic-fidelity release gates;
- offline JATS4R publication profile;
- pinned JATS 1.4 Article Authoring / MathML 3 DTD validation.

For PDF, Studio renders the final bytes with the pinned Vivliostyle service and
records the exact renderer-input HTML digest.

HTML is self-contained and uses the existing restricted OJS galley policy.

### JATS ancillary assets

An ordinary XML-only galley cannot contain dangling package-local references.
For native JATS in a planned issue, inspect the exact article first. The OJS
1.16.0.0 plugin can also advertise native static SVG. A raster-only target
with image support can receive a warned PNG projection before transfer.
Use the [Studio v1 operation](api/editorial-v1.openapi.json) and follow
[ADR-041](architecture/adr-041-jats-images.md) for limits and receipt checks.

## Provenance

Every transfer carries the exact publication-build manifest that corresponds to
the transferred bytes. OJS independently checks the manuscript identity,
revision/profile provenance, format, filename, media type, byte length,
SHA-256, renderer metadata and deterministic build identifier.

The `.omi-build.json` object is used for verification and is not exposed as a
public OJS galley. The OJS receipt returns the verified build ID and artifact
digest.

## Compatibility

The Publication UI and Studio server use `omi-publication-artifact/1`
directly. The earlier HTML-only transfer endpoint is intentionally removed
because the integration is still in internal testing and does not require a
compatibility layer.

The same Publication panel supports OMP Integration 1.4.0.0 or newer through
the provider-neutral artifact client. OJS and OMP credentials and native
representation semantics remain separate.

Personal OJS API keys are stored per installation in the separate Studio
identity/profile database. A user may register more than one OJS installation.
When an OJS connection is selected, the Studio server resolves only the key
whose normalized installation URL exactly matches that connection. The key is
sent only as the native Bearer authorization header to the fixed, trusted OJS
endpoint; it is never returned to the browser, placed in the artifact request
body, or stored in the publication-build manifest.

## Verification

Run:

```bash
npm run test:publication-artifact
npm run test:publication-release
npm run build
```

The route tests verify connection ownership, trusted destination handling,
editor credential isolation, fixed-endpoint forwarding and preservation of OJS
403/409/422 responses. Artifact tests verify the Studio publication-build
payload and the JATS package-local-media boundary.

A real OJS 3.5 Production-stage acceptance run is still required for release
evidence; mocked route tests do not replace PKP installation testing.

## Optional journal EPUB 3 (Preview)

For a single study, inspect its unpublished OJS Production publication and choose **EPUB 3 (Preview)**. For a planned issue, inspect the issue workspace and select EPUB for each intended article. Review the files, language and file component before confirming. The plugin needs PHP ZipArchive and native publication edit permission. The API checks the exact build digest, validates the bytes through the isolated EPUBCheck worker, then inspects the journal, issue (when assigned), publication version, EPUB capability and workflow token again. A successful transfer leaves the galley unpublished. The other formats can be prepared and transferred independently.

Choose **Download complete issue · EPUB 3** for a single reflowable reading copy, including the cover when configured, title matter, imprint, public editorial board, and articles in manuscript order. The EPUB includes the available journal identifiers and language variants. Each article retains its own DOI and reader links. Approving the current printed ranges adds a page-list entry at each verified article start. Intermediate print pages require a finer-grained verified mapping and are omitted. Missing images, unresolved note projections and unsupported objects block proof preparation with a diagnostic.

## Whole-issue galleys and native article images

Studio can return the complete planned issue as a PDF or HTML galley with OJS
Studio Integration 1.14.0 or a compatible later receiver. The Studio connection
routes `issue-pdf` and `issue-html` under `/api/v1/integrations/connections/:connectionId`
inspect that issue independently of the per-article `publication-artifact` path.
They bind the installation, journal, issue, language and inspected state. The
receipt identifies the native issue galley and file and confirms the artifact
digest and build. Explicitly confirm the prepared selection. An attempted
transfer cannot be replayed from the same preparation; after uncertainty,
inspect the result in OJS before preparing again. Independently accepted
article files remain in OJS if a later whole-issue operation fails.

The whole-issue PDF must fit the 32 MiB connector limit. Studio reserves
verification input capacity before reading it and checks the exact bytes with
asynchronous SHA-256 against the prepared parent build. Base64 transport and
other browser memory are outside that verification budget.

OJS Studio Integration source 1.15.0 adds native JATS images for eligible
planned articles. Use this path only with a receiver advertising the
article-scoped image URL template. The validated XML and the digest-bound
image bytes are sent together; the receipt must match each image digest.
Replacing the native JATS can retire its previous image URLs. This is separate
from the issue galley, and neither operation publishes the issue or article.
Whole-issue EPUB remains a separate download.
