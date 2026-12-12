# LCC-09a — Reproducible local long-issue performance evidence

Part of [#1391](https://github.com/open-manuscript-initiative/open-manuscript-studio/issues/1391).
Hardware-aware scheduling and optimization need a measured baseline before
a latency or resource budget becomes a release gate. This increment extends
the existing staged native publication candidate, rather than introducing a
second renderer, deployment or benchmark service.

## Workload

A deterministic synthetic A5 HTML issue has 74 explicitly broken physical
pages and eight article ranges of 10, 10, 9, 9, 9, 9, 9, and 9 pages.
It contains 152 numbered synthetic reference-note markers and eight
synthetic DOI links. These are fixed text markers, not semantic footnotes;
this fixture is intentionally separate from the manuscript-level LCC-01
pagination and DOI acceptance fixture.

Each repetition exercises the real pinned Vivliostyle renderer on the
staged loopback workstation, inspects all physical pages using its actual
qpdf/Poppler tools, extracts all eight article ranges, and inspects every
extracted artifact. Count, exact ordered page markers and exact ordered
reference markers are verified for the parent and each slice. Output
PDF bytes and renderer identity are checked. The workload stops at the
first failed operation; it never retries a document request or contacts
a shared Studio processing endpoint.

## Running and reading the evidence

The existing Linux workstation native candidate workflow invokes its
publication smoke with `--long-issue-runs 1`. Operators can explicitly
select 1, 2 or 3 repetitions on an isolated staged Linux candidate using
the same smoke command and exact dependency evidence arguments. No
production endpoint, credentials, manuscript, new dependency or signed
release is needed. The smoke's existing loopback worker has CPU admission
disabled to avoid unrelated CI contention; memory admission, operation
limits and recovery protection remain active. This is a measurement
configuration, not a recommended workstation resource policy.

The `runtime-evidence/publication/smoke.json` artifact contains the
`longIssueBenchmark` section (`omi-workstation-long-issue-performance/1`).
The containing receipt binds the candidate and dependency manifest
hashes, source SHA, target, Node and Chromium identities. The benchmark
adds exact HTML and JSON request digests, fixture dimensions, renderer
output digest and each range's output digest; per-operation it records:

- Client elapsed milliseconds around the HTTP request and full response.
- Request and response body bytes (not headers, packet counts or remote
  traffic).
- The worker's completed attempt elapsed time, Node user+system CPU time,
  and Node resident memory at the end of the attempt.
- Available memory snapshots before/after each operation, the configured
  reserve, and available logical parallelism.

The sum of operation durations excludes resource probes and fixture
validation. These are elapsed-time and Node-process measurements, not
peak memory, total Chromium/Java/process-tree CPU, or a full-host load
measurement. The worker's resource snapshots may vary and a single
repetition does not establish a percentile or a cold/warm comparison.
No manuscript data, response text, local path or pairing code is exported
in the receipt. Only synthetic fixture digests and numerical evidence are
stored. The test does not assert equal PDF bytes across independent runs.

Unit tests exercise deterministic fixture dimensions and ranges, missing/
duplicate/reordered markers, resource report validation, bounded wait,
exact slice requests, repeated measurement and failure without retries.
The Linux candidate runs the actual tools. The other native candidates
continue their existing smoke without falsely claiming page/slice coverage.

## Remaining work

Compare same-source measurements on physical Windows/Linux/macOS
workstations (with verified tools), measure process-tree peaks and
editor responsiveness, and use the observed evidence to prioritize
incremental computation and backpressure. Independently validate the
reference manuscript's actual footnotes, clickable DOI annotations, images,
fonts and visual fidelity. The local workload does not measure Studio
server load; the controlled 20/50/100 user server/client comparison
belongs to LCC-12. Neither this evidence nor an isolated CI result closes
LCC-08 physical release acceptance, LCC-09 or LCC-12.


## LCC-09b — Linux process-tree and temporary-storage sampling

The long-issue smoke now creates a private harness-owned temporary parent
and directs the candidate's TMP, TEMP and TMPDIR there before launch.
The existing per-attempt workspaces and recovery policy remain intact.
After reaping the worker, the harness attempts to remove only the empty
parent and records the result; it never sweeps retained files.

Each HTTP operation has a separate `samples` receipt
(`omi-linux-workstation-samples/1`). The observer samples Linux procfs
and the private temporary parent before the request, every 50 ms plus
scan time, and after the response and idle check. It uses bounded scans,
PID/start-time identities, ancestry and previously observed reparented
descendants. It never signals a process. Recorded measurements include:

- Sampled peak summed RSS and observed process count.
- Observed CPU tick deltas and lower-bound mean CPU core-equivalent
  utilization (1000 permille means one logical core).
- Sampled peak apparent and allocated regular-file bytes under the
  temporary parent. Hard links are counted once; symlinks are not
  traversed. File contents are not read.
- Sampling window, target interval, sample and partial/unavailable
  scan counts, and sample-limit status. Unavailable metrics are null.

Request latency is measured separately; the sampling window also
includes the initial/final scans and idle check. Compare like-for-like
runs because the observer itself adds overhead. Short-lived or
unobserved detached processes and activity between samples can be
missed. RSS counts shared pages repeatedly. CPU deltas omit execution
before first and after last observation; they are not kernel lifetime
accounting. Allocated bytes are file block counts, not volume-level
usage, deleted-open file usage, directory metadata or write amplification.
Noncooperating tools writing outside the parent are not measured.

The existing Linux CI candidate runs the sampler automatically. This
supplements the Node-process metrics, without adding production runtime
telemetry, dependencies, remote fallback, performance pass thresholds
or changes to admission policy. Windows/macOS physical-device measurement,
true process-tree peak accounting and server load comparisons remain
outstanding. Regression tests cover PID reuse, reparented children,
partial scans, bounded symlink-safe disk enumeration, a real child
process and integration with per-operation measurement.


## LCC-09c — Receipt comparison and first allocation reduction

The first actual Linux candidate baseline is the
[workstation workflow run 48892442221](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/48892442221),
artifact `workstation-runtime-evidence-linux-x64` (ID 16578806760).
The publication receipt identifies tested source
`667d7832e94835f8cccd8a7c02ca71d41d612b56` (PR #1434 merge-test commit),
Node 24.24.0, Chromium 151.0.7922.34, four available logical cores and
a 256 MiB admission reserve. In one unsampled hosted run:

| Operation group | Sum of client operation times |
| --- | ---: |
| Render 74-page PDF | 4203 ms |
| Inspect complete PDF and eight slices | 255 ms |
| Extract eight article slices | 210 ms |
| Total (18 operations) | 4668 ms |

The full PDF was 144473 bytes. The eight extraction requests uploaded
1155784 body bytes (the same PDF eight times). A hypothetical single
upload for all eight ranges would avoid 1011311 of these body bytes.
This is a traffic calculation, not a measured improvement. Total
request and response body bytes were 1685547 and 597152 respectively.
Node RSS at the end of rendering was 99 MiB; this is not Chromium RSS
or a peak memory measurement. One hosted observation is not physical
device acceptance. No server load or real journal timing is inferred.

Use the existing synthetic smoke receipts:

```sh
python scripts/compare-workstation-benchmarks.py baseline-smoke.json
python scripts/compare-workstation-benchmarks.py baseline-smoke.json candidate-smoke.json
```

The Linux candidate also writes `benchmark-summary.json` alongside its
existing `smoke.json` receipt. The comparator accepts the fixed workload
and one to three runs, reconciles per-operation totals, checks source and
tool identity fields, requires matching fixture digests for comparison,
and summarizes per-run and median time, traffic and memory observations.
It discloses differing tool/policy/sampling identities, missing/partial
sampling and unverified host/dependency equivalence. Numeric deltas are
descriptive only; they do not prove speedup or release acceptance. Do not
compare an unsampled and sampled run as an equivalent latency experiment.

The first production change removes a redundant full-input PDF copy
from direct local range extraction. The local HTTP handler uses the
already admitted Buffer directly rather than constructing the hosted
Unix-socket envelope and decoding it again. The common executor retains
range, PDF signature and actual physical-page checks and now checks
output file size before reading it. The shared server's existing socket
protocol remains unchanged. This removes one source-sized allocation
per direct extraction; no speed or peak-memory reduction has yet been
measured on this code. Regression tests exercise invalid local inputs and
the real selected-article DOI annotations through both executor entry
points. No new persistence, automatic fallback or re-render is introduced.

Next: a bounded, negotiated multi-range local extraction contract that
can reuse a single verified input and physical page count without
weakening reviewed range confirmation or artifact provenance. Renderer
profiling remains important because rendering dominates this baseline.


## LCC-09d — Bounded multi-range local extraction

The existing paired loopback worker advertises the optional
`X-OMI-Workstation-Pdf-Batch: 1` capability in its authenticated handshake.
A captured workstation lease can submit `POST /slice/pdf-batch` with
the complete immutable reviewed PDF, its SHA-256, confirmed physical
page count and two to eight ordered, non-overlapping inclusive ranges.
The endpoint is never called through the shared Studio API. Older
workstations, shared-server sessions and single-range operations
retain the original single-range contract. Larger sets are partitioned
into groups of at most eight before transmission; a failed batch is not
retried as single requests or sent to another provider.

The local worker verifies the source digest and actual parent page count
once, writes one source file in the existing owned job workspace, and
runs qpdf sequentially for each range. Each output must have the exact
requested physical page count. A cumulative 96 MiB PDF output limit,
eight-range limit, 180-second aggregate tool-stage deadline and current
memory reserve check before allocation bound the batch. Existing request,
subprocess and cleanup policies continue to apply. These are admission
limits, not an OS memory/disk quota. No persistent PDF cache or new tool
dependency is introduced.

The successful response media type is
`application/vnd.omi.issue-pdf-slices`. The binary envelope contains
eight ASCII magic bytes `OMISLICE`, a big-endian uint32 range count,
a uint32 parent page count, and 32 raw parent SHA-256 bytes. For each
ordered range, 44 bytes contain first page, last page and PDF byte
length (three uint32 values) and the raw SHA-256 of that PDF. The PDFs
follow contiguously in range order. No partial success or trailing data
is allowed. The client bounds the response, validates all identities,
lengths, signatures and digests before returning any artifacts, then
retains the existing per-article/chapter derivation manifest and
checks the reviewed source/layout/processor lease again. This is
integrity evidence, not independent print conformance.

The Linux candidate keeps the original 18-operation baseline and adds
a separate actual batch extraction of the same rendered PDF and eight
physical page inspections. It verifies all page/reference markers and
records the batch result digests and observed resource samples. The
summary validates batch sizes and savings separately. For eight ranges,
one request replaces eight full-PDF extraction requests, so source
body bytes for the extraction phase fall by 87.5%; the actual savings
in bytes and time are recorded by CI. This does not reduce initial
render time or the separate original full-issue inspection. Results on
real publications and physical Windows/macOS/Linux devices remain
acceptance tasks.

Regression coverage includes real qpdf DOI annotation preservation,
invalid ranges, incorrect parent identity/page count, insufficient
output memory, negotiated and legacy OJS review transport, corrupt
artifact rejection and zero automatic shared-server fallback.


## LCC-09e — Renderer phase evidence and bounded input/output copying

The sampled LCC-09c Linux candidate completed successfully in
[workflow 48895168351](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/48895168351),
artifact 16581015350, tested source
`2e144e2b65084a05dad115966a4fc5f08483c7c2`. The exact synthetic
HTML/job hashes match LCC-09a. One sampled run recorded 4393 ms for
rendering and 5007 ms for the 18 legacy operations. Rendering ended
at 98 MiB Node RSS; sampled summed process RSS peaked at 1418940416
bytes, with 11 observed process identities and an observed CPU delta
lower bound of 5010 ms. One of 74 process scans was partial. These
are observed sums, not a deduplicated memory peak or complete lifetime
accounting. The earlier 4203/4668 ms observation was unsampled;
different hosted execution conditions and instrumentation mean that
these results do not establish either a regression or a speedup.

The local direct PDF response now includes `X-OMI-Render-Timing`,
a fixed numeric `omi-render-phases/1` JSON record, only on success.
It reports rounded milliseconds for:

- HTML safety/size validation.
- Pinned CLI version check, including whether the existing version
  promise was reused.
- Creation of the stage directory, offline CSP insertion and writing
  the HTML.
- The complete CLI build invocation, including its startup, Chromium
  startup, pagination, output generation and process completion.
- Reading and validating the PDF output.
- Stage cleanup.

The total is measured on the monotonic clock. Rounding can make the
sum differ by a few milliseconds. CLI internals are not separately
instrumented: the build duration is not pagination-only time. The
outer HTTP receipt still covers admission, JSON parsing, the outer
workspace, response delivery and other work outside these phases.
No paths, source text, raw process logs, background telemetry or
extra remote request are introduced. The candidate records timing
from its initial small direct render and from each long-issue render;
the existing comparison script validates and summarizes phase medians.
The new header is local-only, and the shared worker's API/socket
response format remains unchanged.

Large HTML sources are staged in at most 256 Ki UTF-16 code-unit
chunks, with surrogate-pair boundaries preserved and the identical
offline CSP insertion. Smaller sources retain the single-write path.
The renderer output is checked as a regular bounded file, opened
without following a replaced symlink on Unix, and read into a single
size-bounded allocation. The direct local worker checks its current
available-memory reserve before that allocation. It returns a Buffer
view of the completed PDF instead of copying all output bytes again.
A rejected allocation yields the existing local low-memory status;
the workspace is cleaned up and no remote retry occurs. These reduce
specific avoidable allocations, not the renderer's aggregate process
tree memory or Chromium layout cost.

Tests cover exact UTF-8 staging including a surrogate pair on a chunk
boundary, no overwrite, output size and memory rejection, valid real
renderer phase receipts, reuse of the version promise, failure
without success timing and validated synthetic benchmark reports.
Fresh CI and same-configuration performance evidence are required
before quantifying any speed or memory improvement. Further renderer
work should follow the phase measurements; do not enable long-lived
shared Chromium processes or cross-document caches without explicit
isolation, invalidation and release acceptance.


## LCC-09f — Explicit, change-sensitive reuse of a completed local render

The visual PDF export panel offers an unchecked-by-default option to
reuse the last unchanged local PDF. This is intentionally a small first
step towards incremental computation, not a pagination cache or an
assumption that a new render would produce identical bytes.

A single successful, identified Vivliostyle PDF may be retained in
the mounted panel's memory for at most 120 seconds from its first
successful preparation. The retained HTML is limited to 4,194,304
UTF-16 code units (at most 8 MiB of code units), the PDF to 32 MiB,
and the filename to 512 code units. Larger exports still use the
ordinary rendering path; only reuse is disabled for them. The lookup
requires the same open manuscript snapshot, exact generated HTML
(including layout, embedded resources and interaction policy), filename
and opaque identity of the captured local pairing/API base. No
credential or processor lease is stored in the reuse entry. Unknown
renderer versions and incomplete PDF signatures are not retained.
A hit returns the identical immutable PDF Blob and original renderer
identity, without another rendering request. The ordinary publication
build sidecar path still runs for every delivery.

The panel explicitly tells the user that an existing artifact was
reused. The option can be disabled or the entry discarded to force
a fresh render. Hits do not renew the expiry. The entry is cleared
on manuscript changes/close, account identity or session changes,
processor selection/re-pairing/package invalidation, PDF mode changes,
manual discard, pagehide and panel unmount. An in-flight render cannot
repopulate an invalidated entry. A changed manuscript or account
prevents delivery of a stale prepared PDF. The scope is neither
persisted nor shared across panels, tabs or devices.

The cache deliberately reuses historical output, rather than claiming
the external renderer is still running or that installed fonts,
toolchain resources or environment are unchanged. Re-pair after an
external processor restart; request a fresh render after an external
environment change. No automatic reuse is introduced into PDF/X,
OJS/OMP final publication transfer, the HTML/print preview iframe,
the shared server or other export surfaces. No background telemetry,
new persistent document store or server fallback is added. Existing
downloads explicitly prepared by the user have their own lifecycle.

The regression suite covers exact matches and misses, opt-in,
expiry without renewal, scope changes, input/output limits,
metadata immutability, failed rendering and invalidation during a
render. The browser transport regression verifies that a hit sends
no additional PDF request and re-pairing (even with the same code)
forces fresh local processing. Further incremental layout needs
explicit pagination dependency and cross-page footnote/header
invalidation; an unchanged source prefix alone is not proof that
its physical pages can be reused safely.

## LCC-09g — Dual-clock reuse expiry

Reuse requires both wall-clock and monotonic elapsed time to remain below
120 seconds. Clock rollback still invalidates the entry; a wall-clock
correction that masks elapsed time cannot extend its monotonic lifetime.
The existing timer and explicit invalidation remain unchanged. This does
not imply that browser suspension permits timely timer execution.

## LCC-09h — Page-lifecycle-scoped optional reuse

The optional in-memory PDF entry is discarded when the document becomes
hidden, on pagehide and when the export panel unmounts. Retention remains
suspended until the document is visible and presented again. A render
started before suspension cannot populate the cache after it resumes;
exports performed during suspension still render normally but are not
retained. This does not cancel explicit exports or revoke already
prepared downloads. Hidden startup, pagehide/visibility event ordering,
resume, disposal and in-flight invalidation have regression coverage.
The browser transport case asserts that no hidden-page reuse or shared
server fallback occurs. Native OS process suspension without a browser
lifecycle event still relies on the existing expiry checks; physical
platform acceptance remains outstanding.

## LCC-09i — Guarded PDF preparation and delivery

The PDF export panel keeps its manuscript, account and processor checks active
through publication-build sidecar preparation and final delivery. Reading the
artifact for its digest is asynchronous; an export invalidated during that read
is rejected before hashing or exposing a download. Separate operation generations
also remember intervening document/session changes. Switching away and returning
to the same manuscript object or account session cannot reactivate pending work.
Expected asset externalization and the export checkpoint happen before the
committed source generation is captured.

On the web, the PDF and verification JSON buttons and the reuse-success message
appear together only after guarded preparation succeeds. A stale completion
offers neither file. Hiding the page still only suspends optional cache retention;
it does not cancel an explicit export or revoke an already prepared download.

Native delivery rechecks the supplied guard after loading its platform modules,
after choosing a path and after reading the PDF bytes, immediately before the
first write. That first write accepts the snapshot for delivery. Later document
changes do not deliberately interrupt the matching sidecar save; success UI is
suppressed when the original panel context is no longer current. This is not an
atomic two-file transaction: IO errors and cancellation of a mobile sidecar
picker can still leave a partial pair. The existing save-result flags report
those outcomes. The optional guard preserves compatibility for other exporters.

The browser regression uses the actual export panel, its reuse checkbox and
separate download buttons. It checks one local render for two unchanged exports,
the downloaded PDF bytes, both output and renderer-input digests, original
renderer identity, and zero shared-server processing requests. Delayed-sidecar
cases cover manuscript, account and pairing changes, including change-and-return
sequences, followed by successful fresh exports. Native module mocks exercise
invalidations before the picker and first write, cancellation, and completion of
the accepted desktop/Android PDF and its digest-matched sidecar. These synthetic
transport and native-adapter regressions do not establish renderer conformance or
physical-device save-dialog acceptance.

## LCC-09j — Streamed PDF response byte budgets

Ordinary render and slice responses now count actual streamed bytes before
retaining them, using the existing 96 MiB PDF limit. Physical-page evidence uses
the same reader with its existing 16 MiB limit, and the local binary batch reader
shares it with its existing 96 MiB plus envelope allowance. Missing, understated
or compressed-content lengths cannot bypass the actual decoded byte limit.
Oversized or malformed declared lengths are rejected before body consumption;
the declared length is not required to equal the decoded length.

Storage is accumulated in blocks of at most 256 KiB. This bounds retained part
metadata even when the response arrives in many tiny chunks. Incoming chunks are
copied before the next read, preserving exact bytes if a producer reuses its
buffer. The reader rejects before retaining an over-budget chunk, cancels the
stream and releases its reader lock. A failed or non-settling cancellation does
not delay reporting the original failure. Caller aborts interrupt pending reads
and retain their original reason.

These are application-level response budgets, not a hard browser or process RSS
limit: upstream network buffers, the current incoming chunk, Blob construction
and subsequent decoding/validation can require additional memory. MIME, PDF
signature, page-count/order and batch identity/digest checks remain in place.
Accepted output bytes and renderer metadata are preserved.

Renderer error bodies are separately limited to 64 KiB before JSON parsing.
Valid error messages remain available; oversized or malformed error payloads use
the existing HTTP-status fallback. No retry or destination change is introduced.
Cancelling an oversized local response releases its existing queue ownership so
the next queued local request can proceed.

Regression coverage includes exact limits, dishonest headers, byte views,
fragmented UTF-8, tiny and mixed-size chunks, mutable source buffers, read errors,
pending aborts and cancellation failures. Public PDF API tests exercise the real
96 MiB/16 MiB/64 KiB boundaries. Browser cases use the captured local processor
and queue with synthetic streaming loopback responses, check successful local
recovery and assert no shared-server processing request. They establish client
transport behavior, not independent renderer or physical-device acceptance.

## LCC-09k — Asynchronous sidecar byte digests

Publication sidecar preparation uses native asynchronous SHA-256 for the exported
artifact and its optional renderer input. Large PDF and HTML byte hashing no
longer runs through the synchronous JavaScript SHA-256 loop in this path. The
synchronous manifest API remains available to other callers. Both APIs share
private metadata validation and identity assembly, retaining the exact manifest
schema, build identifier and serialized fields for the same inputs and timestamp.

Revision integrity, the required export checkpoint and the publication-profile
digest are checked before submitting either native hash. All metadata and byte
lengths are captured before yielding. WebCrypto receives both exact byte views
before the first await and snapshots their contents; later caller mutations
cannot change the accepted build. No public API accepts caller-asserted artifact
digests as a replacement for hashing the bytes. Native hashing errors propagate
without synchronous hashing or remote-processing fallback.

The optional currentness guard is rechecked after hashing and before delivery.
The styled PDF panel therefore retains its document/account/processor checks
through the new asynchronous boundary. Other sidecar callers retain their
existing optional-guard behavior. Native delivery captures the artifact Blob
and filename before preparation so replacing caller input properties cannot
pair the manifest with a different saved artifact. Page visibility changes still
only suspend optional reuse; they do not cancel explicit exports.

This removes one additional full JavaScript copy of the artifact on the sidecar
path. It does not impose a total-memory ceiling: Blob.arrayBuffer still
materializes the bytes and WebCrypto takes its own internal snapshot. Native
hashing cannot be interrupted after submission; obsolete results are rejected
when it finishes. Semantic-state extraction/canonicalization, profile hashing,
UTF-8 encoding and the small manifest-identity hash remained synchronous in this
increment; LCC-09m below subsequently moves state/profile SHA-256 to WebCrypto.

Regression coverage compares the asynchronous output with a captured legacy
manifest and independent SHA-256 results, including exact offset views and
mutations during a delayed native digest. Native save tests cover invalidation,
hashing failure/recovery and artifact/filename replacement. Browser tests use
the actual PDF export panel, queue controls, local processor transport and
downloads, with a genuine WebCrypto digest whose completion can be held by the
test. They prove UI event processing during the wait, exact sidecar parity,
stale-delivery suppression and local recovery. These synthetic regressions do
not constitute a device performance benchmark or renderer acceptance evidence.

## LCC-09l — Asynchronous whole-issue and slice provenance

Whole-issue planning now uses the asynchronous manifest builder for the exact
rendered parent PDF and renderer HTML. Extracted study and OMP chapter PDFs use
an asynchronous slice builder with the same derivation validation as the
retained synchronous API. This extends LCC-09k beyond the single-artifact sidecar
path to the parent-and-slices publication workflow. No new rendering pass is
introduced, and the original renderer identity, physical ranges, parent PDF
digest, layout key and OMP chapter identities remain bound to the output.

Slice preparation captures the expected parent profile/state digests and every
derivation field before yielding. The native hash snapshots the accepted bytes;
later changes to caller-owned parent objects cannot alter the accepted expected
values or extraction evidence. The asynchronous and synchronous slice APIs
produce the same build identity and derivation JSON for identical inputs.

The planner checks its captured processor after reading the parent bytes and
again after asynchronous provenance. Existing panels continue to check current
manuscript/layout context before exposing a prepared plan. Extraction carries
its existing reviewed-source/layout/processor guard through the slice byte read
and asynchronous hash. A stale result or digest failure rejects the operation;
the result list remains private until every reviewed range has succeeded.
No partial list is exposed and no automatic retry or destination change occurs.

Slice provenance remains sequential. Even when the workstation returns one
negotiated batch, each slice's provenance finishes before hashing the next
slice; the batch response does not trigger parallel hashing of all artifacts.
Workstations without batch support retain the existing serial request path.
The response-size and range-count limits are unchanged. Metadata extraction,
canonicalization and profile/state hashing remained synchronous at this stage;
LCC-09m below moves those hashes to WebCrypto. No total browser-memory or
device-speed guarantee is implied.

Unit regressions cover exact slice provenance, chapter identity, invalid ranges,
parent/profile/state mismatch, later caller mutations and native hashing errors.
Browser regressions exercise the actual issue importer, planner, processor and
extractor with synthetic loopback PDF responses. Delayed genuine WebCrypto
results distinguish transport-batch verification from provenance computation
and test sequential progress, stale-result rejection, local recovery and zero
shared-server processing requests. These establish client orchestration and
artifact identity, not independent renderer or physical-device acceptance.

## LCC-09m — Native asynchronous semantic and profile digests

The asynchronous manifest path now also hashes the committed head snapshot,
current working state and publication profile with native WebCrypto SHA-256.
This applies to the sidecar, whole-issue and slice paths introduced above. The
synchronous manifest and revision-commit APIs retain their existing behavior.
Both paths use the same manuscript canonicalization, including stable key
ordering and asset-backed authoring-preview exclusions, and preserve the exact
manifest schema, serialized identity and declared digest letter case.

Declaration compatibility is checked through a shared helper before native work
starts. It checks algorithm, canonicalization, scope, media type, schema,
exclusions and digest syntax; it does not attest that the state matches the
declared value. Missing heads, unsupported declarations and invalid required
fields fail before submission. A missing optional declaration remains supported.
Actual committed-state integrity and working-state equality are checked against
native hash results before manifest assembly, with committed mismatch taking
precedence over a missing export checkpoint. Raw byte jobs may therefore have
started before a semantic mismatch becomes known, but no failed result reaches
delivery.

All canonical byte sources, metadata and expected declarations are captured
before submitting the fixed set of jobs. At most five native hashes run per
build: head, working state, profile, artifact and optional renderer input. Their
promises are observed together, and later caller mutations or attempts to repair
an initially invalid declaration cannot change the captured verification result.
The currentness guard is rechecked after completion. Native errors propagate
without synchronous or remote fallback; already submitted work cannot be
cancelled. Sequential slice preparation remains in effect.

This is a responsiveness tradeoff, not a memory reduction: canonical UTF-8 bytes
and WebCrypto's internal snapshots coexist with artifact/renderer bytes. Existing
transport limits are unchanged and are not a total browser-memory ceiling.
Semantic-state extraction/cloning, canonical serialization, UTF-8 encoding,
revision checkpoints and the small final manifest-identity hash remain
synchronous. Other callers of the synchronous manifest API are unaffected.

Regressions retain the captured legacy manifest and independent SHA-256 checks,
exercise all native failure positions, declaration variants, missing/uppercase
digests, canonical preview exclusions and mutations during pending work. Browser
cases gate genuine native state/profile digests in the actual export panel,
exercise UI events while pending and check stale-result suppression, exact
delivery, explicit recovery and zero shared-server processing. These synthetic
tests establish execution boundaries and integrity behavior, not physical-device
performance or renderer conformance.

## LCC-09n — Shared provenance admission and backpressure

The local HTTP queue releases its operation when response delivery finishes.
That does not cover subsequent Blob reads, canonical metadata preparation or
native provenance hashing. Different export surfaces could therefore overlap
their whole-manuscript and artifact snapshots even when HTTP requests were
sequential. The asynchronous manifest builder now shares a per-tab admission
budget across sidecar, issue and slice callers.

The browser's optional `navigator.deviceMemory` value is only a hardware hint,
read when this module loads. It is not free-memory telemetry or a guarantee that
an allocation will succeed. The fixed application policy is:

| Reported device memory | Concurrent builds | Aggregate native input bytes |
| --- | ---: | ---: |
| Positive, at most 2 GiB | 1 | 128 MiB |
| More than 2 GiB and less than 8 GiB, or unknown/invalid | 2 | 256 MiB |
| At least 8 GiB | 2 | 512 MiB |

Admission acquires a slot synchronously before manuscript extraction or
canonicalization. Artifact and optional renderer input sizes are reserved before
metadata preparation. Each canonical JSON string's exact UTF-8 length is counted
without an encoded allocation and reserved before encoding. Surrogate pairs and
lone-surrogate replacement match `TextEncoder`. The sum includes committed state,
working state, profile, artifact and optional renderer input. Identical inputs
still count separately when submitted as separate native jobs.

A full slot/input budget fails immediately with a message to wait and retry
locally. An individual build that cannot fit fails with a message to reduce the
export or use a device with more memory. It does not silently omit verification,
queue a caller-owned mutable manuscript, retain another artifact copy, or change
processing destination. The policy can reject an artifact/HTML combination even
when each transport size is separately valid; transport limits remain unchanged.
Raw typed-array offsets and lengths are captured without a full copy. Buffer
growth cannot increase the amount submitted; a view shortened before hashing is
rejected. Direct string and byte inputs submit all native calls before the first await.

After native submission, an independent all-settled cleanup owns the reservation.
One native failure is reported promptly, while the slot and bytes stay reserved
until all siblings finish. Immediate retries therefore cannot create unbounded
overlapping native snapshots. Preparation failures release immediately. A
currentness failure after hashing also releases normally; active native work is
not cancellable. A never-settling native operation keeps its reservation for that
tab lifetime rather than being falsely treated as released by a timer.

This bounds admitted build count and aggregate native input bytes, not browser
RSS or all allocations. LCC-09o below brings Blob reads under admission.
Source extraction/cloning and canonical JSON string construction remain
synchronous and can allocate before the corresponding byte reservation. Each
submitted input length is counted once; encoded arrays and WebCrypto's internal
snapshots can coexist, so physical copies are not summed or bounded. Renderer
processes, unrelated hashing, other tabs and previously prepared downloads also
remain outside this accounting. No
manuscript, credential or artifact enters the budget controller, only numeric
accounting. The synchronous manifest API and existing local transport queue are
unchanged.

Unit regressions cover policy boundaries, exact UTF-8 sizing, numeric accounting,
preparation rejection, concurrent admission, native failure with pending siblings,
stale completion, input mutation and explicit recovery. Browser cases exercise
shared admission through the real export panel, held genuine native digests,
aggregate byte pressure and matching PDF/sidecar downloads after an explicit
retry. These establish bounded admission and recovery behavior, not measured
peak-memory reduction or physical-device performance.

## LCC-09o — Reserve before reading publication files

An export can finish receiving its PDF while another export is still verifying
a file. Previously both could allocate full artifact buffers before checking
the shared budget. Sidecars, whole issues, articles and chapters now pass the
immutable Blob to the asynchronous builder. The builder acquires the same
per-tab slot defined above and reserves the artifact size, renderer input and
canonical metadata before the full Blob read. It charges the artifact once
across the read and hashing. An oversized input or a busy tab can therefore
fail before the browser allocates another full artifact buffer.

The builder captures the accepted metadata before yielding. If the renderer
input is a mutable view, the Blob path copies its exact byte range before
waiting. Strings and direct byte inputs retain their previous submission
behavior. After reading, the builder rechecks currentness and length, and the
slice path checks the PDF header and end marker on the actual bytes being
hashed. Failed reads, invalid slices and stale work release their reservations
without submitting native jobs. Once submitted, all native siblings must settle
before the reservation is released, including after an early error.

Local batch transport checks acquire and release one reservation per extracted
file, in sequence. The later derivation check uses a fresh reservation. Neither
phase holds one slot while requesting another, so the one-slot policy also
supports complete batches. No partial article or chapter list is delivered.

Export panels check for saturation before starting expensive work. The check
does not hold a slot across rendering, a save dialog or human review. A later
admission check remains authoritative if capacity changes or the final size
is unknown. The interface distinguishes a temporary conflict from an export
that exceeds its own limit in all 25 complete catalogs. There is no automatic
retry or change of destination. Local print preview remains independent.

The accounting covers verification inputs. It does not bound the browser's
total memory, renderer processes, transport storage, archive construction,
downloads or other tabs. Tests use synthetic PDFs and real browser hashing.
Physical-device memory and timing still require separate measurement.

## LCC-09p — Incremental publication metadata admission

The asynchronous export path now checks the shared byte budget while it visits
the committed state, working manuscript and publication profile. It reads a
shallow view of the working manuscript synchronously, with the same portable
scalar conversions as revision snapshots. Image preview exclusion applies only
to asset-backed block visuals, including nested blocks. The editor keeps its
original objects. No reference to that view enters a queue or cache.

The writer sorts each object's keys in code-unit order and preserves array order.
It splits large strings and keys before JSON escaping, keeping surrogate pairs
together. Each escape operation takes at most 8,192 UTF-16 code units. Once a
fragment reaches 8,192 units or the source ends, its exact UTF-8 length is
charged before retaining it. One escaped token can exceed the flush threshold.
A denied fragment stops the traversal and releases the build's partial
reservation before encoding, reading the file or submitting a native hash.
When another build occupies capacity, contention can be detected before the
full size of the new export is known.

After all three sources fit, the writer encodes fragments directly into
exact-length arrays. When every working fragment equals the corresponding
committed fragment and the counts match, one JavaScript byte array serves both
independent WebCrypto submissions. The budget still charges both full lengths.
Neither revision identity nor equal lengths alone allow reuse. A change in the
last fragment still requires a checkpoint. The synchronous builder remains the
compatibility reference.

### Reproducing the metadata measurement

Run the following commands in separate Node 24 processes from the repository
root after dependency installation. For a comparison with the parent revision,
use the same script in both worktrees.

```sh
node --expose-gc --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs scripts/benchmark-publication-metadata.ts normal
node --expose-gc --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs scripts/benchmark-publication-metadata.ts busy
```

The fixture contains 12,000 synthetic multilingual paragraphs and a fixed
revision ID. The busy case holds a numeric reservation with 64 KiB left and
one slot free. Each process warms up once, then reports five observations.
Timing stops when the asynchronous call returns its promise. File completion,
native digest completion, rendering, checkpoint creation and download fall
outside the measurement.

| Median on one Linux environment, Node 24.24.0 | Parent 4c51216 | LCC-09p |
| --- | ---: | ---: |
| Normal preparation | 172.35 ms | 107.18 ms |
| Normal ArrayBuffer delta | 16,639,519 bytes | 8,320,427 bytes |
| Refusal under contention | 117.81 ms | 0.75 ms |

Both normal runs produced build digest
`a1977ec9845073cd7bd0f609c18495aae618dacf069b49594b8c3ff2aad34d82`.
These samples describe one synthetic workload. Garbage collection and machine
load affect the measurements. The ArrayBuffer delta measures the change
between two samples. Peak RSS, browser responsiveness on physical devices and
end-to-end PDF speed need separate measurements. Accepted text fragments,
sorted key lists, final buffers and WebCrypto snapshots can coexist. Traversal
still runs on the calling thread.

## LCC-09q — Front matter resizing during press preview

Closing a preview or applying a different page width can rewrap the title,
subtitle, motto and abstract. The editor used to change each textarea's
height inside its resize callback. That changed the front matter box while
pagination was observing the same layout. Chromium reported undelivered
resize notifications when the parent changed again within that pass.

The editable canvas now collects changed field widths from one observer.
The observer records fractional content widths and schedules work without
reading layout or writing styles. Font completion joins the same pending
set. On the next animation frame the canvas resets the affected visible
fields together, measures their current scroll heights and then applies
the new heights. A height-only notification does not request another pass.
Typing and paragraph style changes still update the edited field during
React layout. Leaving the editing surface disconnects the observer and
cancels the queued work.

The browser regressions listen for resize errors without suppressing them.
They exercise closing and finalizing a press preview, narrowing and widening
multilingual front matter in print and HTML, and repeated font notifications.
The font case checks that each of the four fields is measured once after
three notifications in one turn. Existing pagination checks still require
same-line typing to avoid body measurement and genuine wrapping to reposition
the body. The change is confined to the editor. It leaves PDF content,
delivery checks and the selected processing destination unchanged.
