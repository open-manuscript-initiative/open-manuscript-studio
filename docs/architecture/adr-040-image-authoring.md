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
