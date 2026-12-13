# Publication build provenance

Open Manuscript Studio treats publication files as reproducible build artifacts,
not as additional canonical manuscript sources.

The authoritative scholarly source remains the committed OMI manuscript state.
A publication build records the exact inputs and generator identity used to
produce one exported artifact.

## Model

A publication build manifest records:

- manuscript identity;
- committed revision identity;
- SHA-256 digest of the committed manuscript state;
- publication-profile identity and version;
- a canonical SHA-256 digest of the complete publication profile;
- output format, media type, filename, byte length and SHA-256 digest;
- Studio version/build/commit information when available;
- renderer name and renderer version;
- for PDF builds, SHA-256 provenance for the exact self-contained HTML input
  passed to the renderer;
- build creation time.

The build identifier is deterministic and has the form:

```text
urn:omi:publication-build:sha256:<digest>
```

The digest is calculated from the provenance identity excluding `createdAt`.
Generating the same bytes from the same committed revision, profile, renderer
input and generator therefore yields the same build identifier even at a
different time.

For paged PDF output, the optional `rendererInput` block fingerprints the
exact self-contained HTML consumed by Vivliostyle. This captures live
publication-style, publisher-identity, correction and embedded-asset effects
even when those values are not part of the canonical manuscript state.

## Commit boundary

A manifest may only be created when the current manuscript state matches the
committed head revision. Export workflows must create a checkpoint first when
working changes exist.

This prevents a manifest from claiming that an artifact came from revision
`R` when it was actually rendered from later, uncommitted changes.

## Profile identity

Publication-profile provenance includes both `id@version` and a canonical
profile digest.

The digest detects accidental or unauthorized mutation of a profile without a
version bump and includes presentation assets embedded in the profile, such as
publisher export/print CSS.

## Sidecar delivery

Studio emits build sidecars automatically for JATS, HTML publication packages
and PDF artifacts after the export checkpoint succeeds. The same behavior is
used by the standard export surface and the dedicated JATS/HTML and live
publication export surfaces.

The web Publication Editor offers separate downloads for the artifact
and sidecar. Desktop Tauri builds ask for the artifact path once and write
the sidecar next to the final selected path. Mobile document providers
require a second save operation because they do not expose a writable
sibling filesystem path.

For personal and institutional PDF exports on the web, a separate
[environment receipt](pdf-environment.md#save-and-verify-an-environment-receipt)
links the reviewed rendering environment to the build ID and the exact
bytes of both downloads. This optional `.omi-environment.json` file leaves
the `omi-publication-build@0.1.0` schema, identity and OJS/OMP approval
rules unchanged.

HTML ZIP timestamps are derived from the committed revision timestamp rather
than the current clock so identical committed input produces identical package
bytes and therefore a stable artifact digest.

Sidecar preparation hashes the committed state, current working state,
publication profile, artifact and optional renderer input with native
asynchronous SHA-256. The synchronous manifest builder remains available and
produces the same identity and serialized content for fixed inputs and time.
Both builders validate the committed revision and profile through shared
internal code; callers cannot substitute a self-reported artifact digest.

The asynchronous builder captures canonical bytes, metadata and expected digest
declarations before its first await. It accepts a string, a byte view or an
immutable Blob. For a Blob it reserves the inputs before calling
`arrayBuffer()`, snapshots any mutable renderer view and checks the returned
length. A caller-supplied guard runs again after the read. The builder then
submits up to five native hashes together using WebCrypto's byte snapshots.
The guard also runs after hashing and before delivery. Native sidecar saving also retains
the original Blob and filename throughout preparation. Native digest failures
stop preparation, and an already submitted digest cannot be cancelled; a stale
result is rejected on completion. Semantic-state/profile canonicalization and
the final manifest-identity hash remain synchronous.

Both builders share declaration-compatibility rules. Unsupported declarations
fail before native submission; actual committed-state and working-state checks
finish after the asynchronous hashes. A missing optional declaration remains
supported, and a valid declared value retains its original letter case. Native
jobs can already be in progress when a semantic mismatch is discovered, but a
failed check prevents manifest assembly and delivery. The concurrent canonical
byte snapshots add memory pressure; this change does not impose a total-memory
limit or make canonical serialization asynchronous.

All asynchronous manifest callers in one browser tab share an admission budget.
It limits concurrent builds and the sum of exact native input bytes; the policy
uses the browser's optional device-memory hint, without treating it as available
RAM. A caller acquires a slot synchronously before canonicalization, reserves
raw artifact/renderer sizes before preparing metadata, and reserves each
canonical UTF-8 fragment as it traverses the metadata. All three canonical
inputs must fit before encoding starts. Identical committed and working
fragments can share a JavaScript buffer only after full comparison. Both
native digests still run and each consumes its own budget. See the
[incremental measurement](local-compute-performance.md#lcc-09p--incremental-publication-metadata-admission).
There is no deferred queue of mutable inputs. A busy or oversized attempt fails locally with a retry/size message.
The synchronous compatibility API is unchanged. See the [LCC-09n policy and
limits](local-compute-performance.md#lcc-09n--shared-provenance-admission-and-backpressure).

A rejected native digest reports its error promptly, but the build retains its
entire reservation until every submitted native promise settles. This prevents
retries from accumulating still-running siblings. Preparation failures release
immediately, and successful or stale completed attempts release after settlement.
No timer releases an active native snapshot, and no retry or remote fallback is
automatic. Raw views have captured offsets/lengths; later buffer growth cannot
increase the admitted input, and shrinkage before submission rejects the build.
The artifact length is counted once across the read and native hashing.
Physical copies, sorted object keys, canonical fragments, native snapshots and
other operations still consume additional memory. The [Blob admission
rules](local-compute-performance.md#lcc-09o--reserve-before-reading-publication-files)
also apply to each transport digest in a local PDF batch.

Whole-issue preparation and reviewed article/chapter extraction also use the
asynchronous byte-hashing path. Each extracted PDF retains a separate derivation
record binding the parent build/PDF digest, physical page range, layout key and
optional OMP chapter identity. The slice builder captures these fields and the
expected parent profile/state digests before awaiting native hashing. It retains
the same synchronous API for compatibility and hashes the extracted bytes
instead of trusting a supplied output digest. Extraction awaits each slice's provenance in order,
including after a batched transport response, and returns the reviewed result
set only when every slice succeeds against the current source/layout/processor.

## Artifact verification

Consumers can verify an exported file against the manifest using its declared
byte length and SHA-256 digest.

The sidecar naming convention is:

```text
<artifact filename>.omi-build.json
```

Examples:

```text
article.xml
article.xml.omi-build.json

article.pdf
article.pdf.omi-build.json

article.html
article.html.omi-build.json

article.html.zip
article.html.zip.omi-build.json
```

Publication build manifests intentionally live outside the OMI manuscript
semantic state. Exporting a manuscript does not create or modify scholarly
content and therefore does not create a new revision by itself.

HTML export defaults to one `.html` file with inline styles and embedded raster
images. The reader can open it without extracting a ZIP or keeping a media
directory beside it. The semantic, styled and general export panels also retain
the ZIP option. Missing/corrupt image payloads stop standalone export, and remote
images must first be imported. Both choices retain a verification JSON sidecar
whose digest describes the exact selected artifact bytes.
