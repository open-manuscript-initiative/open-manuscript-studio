# ADR-041 — JATS image negotiation and proof receipts

2026-12-15 · Proposed · Refines ADR-009/010/014/015/017/019/033/037/038.
[OMI #382](https://github.com/open-manuscript-initiative/omi/pull/382) owns
the image capability schema, static SVG policy and shared examples.

## Operation

Use [the editorial contract](../api/editorial-v1.openapi.json):
`POST /api/v1/integrations/connections/{connectionId}/publication-artifact`.
Deploy the server before updating clients. The unversioned Studio route is the
same operation with the same session, origin checks, 48 MiB parser and connection
ownership. The downstream PKP endpoint and credentials are unchanged. Never
retry a failed or uncertain POST against another endpoint or format.

`publication.jats.svg.write` advertises an implementation, not a permission.
Inspect the exact publication under the editor's credential; the proxy rechecks
before writing. Require `omi-jats-images/1`, `image/svg+xml` and `omi-svg-static/1`
for native SVG. Intersect advertised limits with 100 images, 24 MiB decoded total
and 4 MiB per SVG. With raster support only, prepare a warned PNG for a safe
figure before confirmation. Reject unsafe graphics and dangling local references.
A changed capability or token requires new preparation. No cross-platform fallback.

| Native authority | Binding and evidence |
| --- | --- |
| OJS | Planned issue, article, publication, primary locale and permitted genre. Match the article URL template, native JATS file, galley and dependent assets. |
| OMP | Standalone study or exact projected chapter, press, publication and digital format. Use a fresh `jatsImageSet` for the private proof manifest and match it through inspect, validation and transfer. Never infer whole-volume support. |

Verify exact XML references, decoded bytes and ordered SHA-256 receipts.
Validation does not transfer a proof. A successful response must say
`published: false`. Native permissions and access to the parent control delivery;
neither a receipt nor the editor's working state constitutes review or publication.

## Acceptance

Check the pinned plugins and the shared examples in the existing PKP matrix.
Publication tests cover capability loss, unsupported and unsafe SVG, scopes,
digests and legacy clients. Changes to limits, access or admissible content
require coordinated review. No feature-tier promotion. A byte-exact SVG transfer
cannot attest to a subsequent PDF rendering. See [E02](../release/rc-e02-evidence.md)
for the distinct object, appearance and release checks.
