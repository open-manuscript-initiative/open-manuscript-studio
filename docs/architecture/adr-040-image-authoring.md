# ADR-040 — Portable, editable images

2026-12-15 · Proposed · Refines ADR-001/003/004/008/018/023/035.
[OMI #382](https://github.com/open-manuscript-initiative/omi/pull/382) owns
the [v1 schema](../../src/schemas/studio-image-authoring-1.schema.json).

## Decision

An image can have no editing profile. The existing `visual.imageEditing.version = 1`
identifies this extension; do not add another required field or change the OMI-SPEC-320
container. The manuscript, not Tiptap or a transient editor session, owns the committed
recipe. Missing controls mean identity transforms. Preserve original bytes and source
geometry, optional editable SVG and the distinct rendered asset through JSON and
archive round trips, including historical snapshots. Tracing a raster never replaces
its original. Apply crop in oriented source coordinates before flips and rotation.

Validate each present profile against the precompiled schema and the existing
reference, media, decoded-size, geometry and safe XML checks. Neither an asset hash
nor schema validity alone authorizes SVG rendering. Treat `data-omi-vector-layer`,
`data-omi-vector-name` and `data-omi-vector-locked` as local editing hints, never
as access control. Reject unsupported versions and unknown recipe fields before
editable import or rewriting; retain the input for a compatible reader. Readers
without editing support may display a verified rendition but must not overwrite
an unsupported profile. Authoring remains available independently of publication.

## Consequences

Public projections exclude the edit recipe, private source bytes and history.
They use only the selected rendition, subject to [ADR-041](adr-041-jats-images.md).
The manifest and generated validator are checked by the existing conformance job.
Run `npm run schemas:check` and the image portability and SVG round-trip tests
after changing either layer. A breaking profile needs a new version, migration
fixtures and review of unknown-field handling. No database migration.

## IMG-04 — Rectified scans

Keep the pinned v1 contract unchanged. A manual perspective correction opts
the image into the [Studio v2 profile](../../src/schemas/studio-image-authoring-2.schema.json).
[OMI #383](https://github.com/open-manuscript-initiative/omi/pull/383) registers v2 alongside unchanged v1; its canonical bytes are pinned through `omi-schema-source.json`.
It references the v1 source, asset, vector and recipe definitions
and requires a raster original plus four normalized pixel-edge points. The
points start at the upper left and run clockwise in the EXIF-oriented original.
Only strictly convex selections with resolvable edges are admitted. Readers
validate the version and the corresponding schema and geometry in every
snapshot. A v1-only reader rejects a working file containing v2, including in
history. No automatic rewriting of earlier snapshots takes place.

Rectify before tracing or cropping. Estimate each page dimension from the
longer opposing edge, cap area at the source pixel count and round to whole
pixels. The page replaces the original viewport for crop and trace coordinates.
An explicit SVG artboard can still override the page. A stored vector has
already been traced in that space and must never be projected twice.
The two-point guide and border detection only set the usual rotation and
crop. Removing perspective without advanced tone writes v1 for the current edit,
or restores the original if no changes remain. V2 uses the same public projection as v1.

## IMG-05a — Tonal measurement

The optional editor histogram measures the local raster previews before and
after tone adjustments, using the same oriented, rectified, cropped and
resampled geometry. Its 8-bit RGB/luma distributions and endpoint counts
exclude fully transparent pixels. The bounded preview is diagnostic; endpoint
counts alone do not prove source detail loss and cannot certify a full-size
publication rendition. No measurement, cache or histogram UI preference enters
the committed image recipe, the container or the public projection. The pinned
v1/v2 profiles and their validators are unchanged.

## IMG-05b — Advanced raster tone

[OMI #385](https://github.com/open-manuscript-initiative/omi/pull/385) registers
the [v3 profile](../../src/schemas/studio-image-authoring-3.schema.json) without
modifying the pinned v1/v2 bytes. A nonidentity `recipe.tone` selects v3.
It is raster-only, has no editable vector, and may carry v2 perspective
geometry. A neutral correction is omitted; the current profile returns to
v1/v2 (or no profile) as appropriate. Historical snapshots remain intact, so
older readers fail closed even if only retained history contains v3.

For each 8-bit display RGB channel apply its bounded gain, ordered input black/
white points, gamma, and the monotone piecewise-linear curve at fixed inputs
0, 64, 128, 192, 255. Endpoints are fixed at 0 and 255. Then apply the legacy
contrast, brightness and saturation/grayscale operations and round/clamp at the
output. Alpha is unchanged. Preview, detail comparison, worker/fallback renderer
and committed PNG share the operation. This is display RGB correction rather
than an ICC-preserving color conversion. Advanced controls must be reset before
tracing so nonlinear corrections cannot be silently ignored in SVG.

The original asset and rendition keep distinct identities; public projection
removes the entire profile. The OMI-SPEC-320 container, API and database do not
change. The vendored v3 validator is generated and pinned to the canonical
OMI commit; reject invalid ordering and unsupported combinations additionally
at the portable boundary, including every retained snapshot.
