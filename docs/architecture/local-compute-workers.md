# LCC-07 — Bounded client-side workers

## First increment: screen image raster processing

The publication pagination engine already has a dedicated worker client.
LCC-07 adds a second off-main-thread processing path for the screen-only
image renditions introduced in LCC-06. It uses a module Web Worker and
OffscreenCanvas, with a versioned `screen-raster/1` request and response.
The worker receives an immutable Blob and bounded target dimensions,
decodes and resamples the raster, and returns a transient PNG or WebP Blob.
No original asset buffer is transferred/detached, and neither manuscript
state nor publication artifacts are modified.

The existing single active raster-job policy and queued-job count/byte
budgets remain in effect. Each admitted worker gets a 30-second deadline.
A one-shot worker is terminated on completion, failure, malformed reply,
timeout or cancellation; late replies cannot alter the preview. Component
disposal aborts its pending or active request. The client also checks actual
output dimensions and declared media type against the requested rendition.

## Compatibility and failure policy

Where Worker or OffscreenCanvas is not supported, the existing bounded
main-thread resampler remains available. A worker that explicitly refuses
the required canvas capability before decoding may use that same local
compatibility path. Worker startup/runtime errors, invalid responses and
timeouts do not cause the expensive conversion to be repeated on the main
thread. In those cases the existing size-limited original/placeholder
policy applies. No branch invokes a remote processing endpoint.

These are admission and lifecycle limits, not a hard guarantee of browser
process RSS or instantaneous cancellation of underlying browser decoder
internals. The fallback path on older WebViews still performs canvas work
on the UI thread; physical device and memory/performance acceptance remains
required. Browser color conversion produces screen previews only, not
print-ready, ICC-preserving output.

## Verification

- One-shot worker unit tests exercise successful completion, active and
  pre-start abort, stale reply handling, invalid result, runtime failure,
  startup failure and deadline cleanup.
- The previous LCC-06 browser concurrency regression explicitly exercises
  the local compatibility path.
- A separate Chromium regression executes the actual worker and forbids
  main-thread bitmap decoding. It checks correct output size, canceled
  queued work, unchanged source SHA-256 and zero publication POST calls.

## Further LCC-07 work

This increment does not introduce a new WASM binary or migrate the entire
typesetting, import or validation pipeline to WebAssembly. Reuse existing
browser/native workers and WASM engines where supported (including
libxml2-WASM in the JATS processing path), then assess their workload and
platform-specific constraints individually. The generic one-shot transport
can be reused for future bounded local jobs. Worker pooling, resource-aware
scheduling, deterministic cross-platform acceptance and performance receipts
remain tracked under #1391 and LCC-09/LCC-12.


LCC-09a starts the measurement baseline in
[Local compute performance evidence](local-compute-performance.md), using
the same staged workstation candidate and its resource reporting contract.

LCC-11a adds [server document-processing policy](server-compute-policy.md):
operators can disable standalone shared processing while retaining the
coordination and publication trust boundaries. Local operations remain
independent of server policy discovery.

LCC-12a adds the [coordination load benchmark](coordination-load-benchmark.md),
with fixed 20/50/100-actor trials against the real API, Hocuspocus and an owned
PostgreSQL cluster. Its process, traffic and convergence evidence covers
coordination; browser/device measurements and document-processing comparisons
remain further LCC-12 work.

LCC-12b adds the [local/shared PDF comparison](processing-placement-benchmark.md).
It renders the same 74-page fixture through both real processing paths with
identical warmup and reversed measurement order, recording separate API and
renderer process trees plus independent PDF marker verification.

LCC-12c adds the [combined coordination/processing benchmark](combined-coordination-processing-benchmark.md).
It compares fresh baseline, shared-render and local-render arms at 20/50/100
protocol actors, requiring all first-wave edits to be accepted and converged
while the same actual production rendering invocation remains active.

LCC-12d adds [live collaborative reader export](collaborative-revision-export.md).
Two real browser users edit an actual OMI study, export revision-bound PDFs
through local/shared processors, reject a pending export after a peer deletion,
and verify the recovered PDF, sidecar and persisted collaborative state.

LCC-13a introduces the [local PDF compute provider](pdf-compute-provider.md).
An updated workstation and Studio verify the specific request and PDF bytes
for each render while retaining compatibility with older installations.

The [LCC-13 verification summary](pdf-compute-provider.md#lcc-13-verification-at-pr-1498)
covers provider discovery, one-time web and native personal exports, the
institutional web path and the offline native institutional simulation.

See the [LCC-01–13 program review](lcc-program-review.md) for the scope of each workstream, benchmark results and remaining acceptance checks.
