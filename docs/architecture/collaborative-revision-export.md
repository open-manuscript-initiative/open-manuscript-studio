# Live collaborative reader export (LCC-12d)

LCC-12d binds the PDF exported from the production collaborative reader to a
committed local OMI revision. It also checks that a real peer edit invalidates
pending provenance before an obsolete artifact becomes downloadable.

## Reader behavior

On a presentation device, an active collaborative manuscript uses
`PublicationReaderWorkspace` and `MobilePublicationPresentation`. Desktop
collaborative sessions retain their existing publication ownership boundary;
this change does not enable their local layout editor.

Opening or refreshing the reader remains read-only. An explicit **Save print
PDF** action establishes an export checkpoint, captures that committed source
and the selected processor, and creates the existing publication-build sidecar.
It fingerprints the revision state, publication profile, exact renderer HTML
and PDF bytes. It describes the exporting user's captured revision; it is not
a globally agreed latest collaborative revision.

Browser delivery offers separate PDF and verification JSON buttons so each
download starts from a real click. Native delivery uses the existing paired
artifact/sidecar save behavior. Before the first native write, invalidation
blocks delivery; after that write starts, the matching sidecar is completed.

Document/source, account/session, processor pairing, server selection, component
lifetime and page lifecycle changes invalidate pending work. Generation checks
cover changes that return to the original value or object. Ready browser
downloads are also revoked, with a final currentness check at the click boundary.
Refreshing the preview and explicitly requesting another PDF captures the new
revision. There is no automatic retry or change of processing destination.

## Real browser acceptance

`scripts/verify-collaborative-export.mjs` runs two serial placements, each with
fresh application and identity databases in an invocation-owned PostgreSQL 16
cluster. It uses two real authenticated Chromium contexts: an owner with an
emulated mobile user agent and touch support opens the supported presentation
reader, while a desktop peer edits. Both use the actual Studio API, connection
tickets, Hocuspocus and default PDF worker implementations.
The API, renderer and browser/Vite runner use separate child processes with
minimal role-specific environments.

| Placement | PDF route | Studio API processing requests |
| --- | --- | ---: |
| Local | Browser to paired loopback workstation | 0 |
| Shared | Browser to authenticated Studio API to owned Unix worker socket | 3 |

Each placement uses one ordinary paragraph with three fixed five-character
markers: `OMIKP` is retained, `OMIAC` is appended, and `OMIRM` is removed. Their
length stays below the production hyphenator's six-character minimum, so exact
marker checks do not depend on discretionary word breaks. The ordinary prose,
publication style and production hyphenation remain unchanged. A peer first
appends `OMIAC`; the export owner's canonical manuscript must receive this change
through the mounted collaboration bridge. The owner opens the actual publication
reader, leaving its hidden authoring editor mounted.

The fixed sequence is:

1. Export an initial real PDF and its real build sidecar.
2. Begin a second export and hold delivery of its full PDF Blob read during
   provenance preparation, after the renderer has already returned.
3. Use the peer's real editor keyboard action to delete `OMIRM `.
4. Require the owner's canonical manuscript to receive that deletion while its
   authoring view remains hidden behind the reader.
5. Release the real Blob read and require no stale artifact or sidecar delivery.
6. Explicitly refresh and export again. The recovered PDF and sidecar must bind
   the newer committed revision and omit the deleted marker.
7. Close both browser contexts, stop and drain collaboration, then restore a
   fresh Y.Doc from the actual PostgreSQL snapshot and compare its final proof.

The deletion-only edit retains the Yjs state vector while changing the full
encoded update. Acceptance requires both observations and proves that deleted
content is absent from the recovered PDF and persisted state.

The race barrier does not fabricate a PDF, replace a processor, or pause the
renderer. It holds only the asynchronous provenance read of an actual rendered
artifact. This case concerns pending export delivery; it does not claim that
the deletion occurs during renderer execution.
[LCC-12c](combined-coordination-processing-benchmark.md) separately checks
actual renderer-operation overlap at 20/50/100 protocol actors.

## Independent checks

The [LCC-13a provider](pdf-compute-provider.md) check compares each local
job ID, request digest and response digest with the observed exchange. All
three IDs must be different and shared renders must carry no compute fields.
Only the local owner test context receives local network permission for
the isolated Studio origin. The test retains no job ID or request headers
in the evidence files.

For initial and recovered downloads, the controller requires qpdf structural
inspection and a bounded positive physical page count. Poppler text extraction
must contain each expected marker exactly once and omit the deleted marker
from the recovered output. Semantic matching removes only U+00AD discretionary
soft hyphens inserted by the normal print hyphenator. It preserves hard hyphens,
line breaks, whitespace, case and all other characters. Evidence retains both
the raw and normalized text hashes and the exact soft-hyphen count. A failed
marker check reports only fixed marker indices and bounded occurrence counts.

Node SHA-256 independently checks captured canonical revision/profile strings,
the exact outgoing HTML and downloaded PDF against the sidecar. The build
identity and pinned renderer are verified. Final full Yjs update, state vector
and paragraph text hashes must match an independent restoration from the
database. Actual API/worker counters check processing placement; real CORS and
workstation queue controls remain enabled and are not PDF submissions.

There are six real renders across both placements. Four PDFs and four sidecars
are explicitly downloaded and independently verified; the other two exports
are deliberately invalidated before delivery. No automatic rerender or remote
fallback is allowed.

## Running and retained evidence

Use the locked Node 24, PostgreSQL 16, Vivliostyle 11.0.4, lock-selected Chromium,
qpdf, Poppler and font prerequisites from
[LCC-12b](processing-placement-benchmark.md#running-the-benchmark). The dedicated
workflow `.github/workflows/lcc-collaborative-export.yml` installs them, compiles
the server, and executes the committed-source acceptance gate:

```sh
node scripts/verify-collaborative-export.mjs --output benchmark-results/lcc-collaborative
```

It then runs reader boundary regressions with one Playwright worker and zero
retries. Their ordinary development server expands the tracked translation
overlay stub during `predev`, so they run after the clean-source acceptance.
Once the prerequisite contract checks pass, both gates run independently;
a failure in either still fails the workflow.

The checkout must be clean and committed; the output directory must be new.
The gate owns fixed loopback frontend port 5317 and workstation port 43871;
occupied ports fail the invocation. Other service ports and private credentials
are invocation-owned. No existing database or application installation is used.

`evidence.json` and `summary.md` retain bounded identities, digests, counts,
failure codes and confirmed cleanup. They contain no credentials, cookies,
raw manuscript/HTML/PDF content, database URLs or tool paths. Raw verification
inputs stay in private temporary workspaces. Successful cleanup requires child
acknowledgement and normal exit; forced termination cannot certify browser or
renderer descendants. Failed cleanup preserves owned directories and records
a failed result.

## Scope

This is a small synthetic correctness gate on one Linux host, with an emulated
mobile presentation context and a desktop peer. It checks default live
collaboration projection and actual reader export, without enabling
experimental explicit collaboration acceptance or substituting the desktop
layout editor. Physical-device acceptance, complete issue/volume semantic and
visual fidelity, simultaneous rendering capacity, WAN behavior and complete
LCC-12/stable-release acceptance remain separate work.
