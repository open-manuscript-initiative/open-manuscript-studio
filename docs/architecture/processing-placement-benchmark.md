# Local and shared PDF comparison (LCC-12b)

LCC-12b measures the same synthetic 74-page PDF render through two actual Studio
processing paths. It complements the [20/50/100-client coordination benchmark](coordination-load-benchmark.md).
One authenticated actor submits one render at a time. This is a processing
placement comparison, not a simultaneous-user rendering capacity test.

## The two paths

| Mode | Actual execution |
| --- | --- |
| Shared | Driver → production Studio API with a real session → private Unix-socket PDF worker → Vivliostyle and Chromium |
| Local | Driver → paired loopback workstation → Vivliostyle and Chromium; a separate Studio API runs in coordination-only mode |

The API processes, shared worker and workstation are separate sibling Node
processes on one Linux host. The benchmark imports the production HTTP factories
and keeps their real executors, authentication, compute policy and limits.
It does not substitute a renderer or generate a fake PDF. The shared API requires
its owned worker socket; it cannot fall back to rendering in the API process.
The local API has no configured renderer or worker socket.

The controller creates a private PostgreSQL 16 cluster, migrates fresh main and
identity databases, and registers one synthetic account through the real
registration service. Its session is sent only to the shared API. A separate
random pairing token authorizes the local workstation. The workstation owns
`127.0.0.1:43871`, as required by its production Host check. An occupied port is
a failure, never permission to use an existing workstation.

## Fixed workload and measurement order

The driver imports the existing `long_issue_fixture()` generator. Every request
must match the fixed HTML and JSON digests before it is sent:

| Fixture property | Value |
| --- | --- |
| Identifier | `synthetic-fixed-layout-v1` |
| HTML bytes | 80,047 |
| JSON request bytes | 80,227 |
| Physical pages | 74 |
| Article ranges | 8 |
| Ordered synthetic note markers | 152 |
| Renderer | Vivliostyle CLI 11.0.4 |

The schedule is fixed, with no workload-size or repetition override:

1. One complete, independently verified shared warmup.
2. One complete, independently verified local warmup.
3. Measured renders in the order **shared → local → local → shared**.

All six results are retained. The comparison excludes warmups and shows both
measured observations per mode. Reversed order reduces a simple first/last order
bias; two observations do not establish percentiles, a speedup or a capacity limit.
The OS filesystem/font caches are not reset, and this is not an OS-cold test.
Each production render still launches its own CLI/Chromium processes.

This increment measures whole-issue rendering only. PDF inspection by the common
verifier happens after the sampling and render-latency window. Article slicing,
batch extraction, PDF/X conversion and concurrent rendering admission are separate
workloads. The fixture has explicit page breaks and textual note markers; it does
not establish semantic footnote layout or real-manuscript pagination fidelity.

## Measurements and their limits

Before each shared render the driver checks the production compute policy; before
each local render it verifies the paired workstation handshake. Those content-free
requests are counted separately from the render request. Comparable render latency
runs from the POST through receipt of its complete response body.

The existing Linux procfs sampler observes the selected API and processing-worker
trees separately around the control request and render. It stops while both roots
are still alive, before qpdf/Poppler verification. Each tree reports:

- Observed CPU deltas as a **lower bound**, with sample counts and partial scans.
- Sampled peak summed RSS, which includes observed Vivliostyle/Chromium descendants.
- Observed process identities and peak observed process count.
- Sampled apparent/allocated file bytes within its private workspace.

Short-lived processes and work between samples can be missed. Summed RSS can
count shared pages more than once. Two separately sampled component peaks are
never added and presented as an observed simultaneous server peak. PostgreSQL,
the controller, driver and independent verifier are outside those process trees.
GPU/VRAM usage and a browser editing interface are not measured.

Passive observers on the API and worker listeners record actual socket bytes and
request counts without consuming request bodies. Content-Length totals are named
as **declared** request-body bytes. Socket bytes include HTTP framing and exclude
IP/TCP headers; the shared worker's socket uses AF_UNIX, not TCP. Driver request and
response body bytes are separate observations and must not be added as extra
traffic to the socket counters.

A completed shared row requires one real API render, one policy request and one
Unix-worker render. A completed local row requires one workstation render and one
handshake, with observed zero requests and zero bytes at the selected Studio API.
The local processor still receives the document over loopback. These are measured
placement checks, not a WAN-cost or production-isolation claim.

Both rendering workers use the same below-normal priority (Linux nice 10).
The workstation retains its 256 MiB memory reserve; its advisory CPU-pressure
admission is set to 100 for this isolated measurement, matching the earlier
workstation benchmark policy. These settings are recorded and are not a change
to the application's deployment defaults.

## Output verification and reproducibility

After every render, independent qpdf and Poppler tools verify the actual returned
PDF. The result must contain exactly 74 physical pages and every page/note marker
in its expected page and order. The canonical marker-evidence digest is fixed in
the receipt contract. PDF byte digests identify individual outputs; independent
PDF renders are not required to have identical binary metadata.

Both paths use one installed renderer dependency tree, one lock-selected full
Chromium binary and the same host font/verification environment. The receipt binds
the source commit, Studio lockfiles, generated renderer dependency lock, renderer
entry, browser and verifier versions/binary hashes, and the fontconfig-selected
serif font hash. The font observation is not a full embedded-font audit. Dependency
resolution and the host image may differ between future runs; equality within a
run does not establish hardware or dependency equivalence across runs.

The strict contract rejects arbitrary fields, raw paths, credentials, response
bodies and logs. A completed receipt requires the entire ordered schedule, valid
placement and PDF evidence, clean committed source, tool identities and confirmed
cleanup. Failed attempts retain valid partial observations and fixed failure codes.
No document request is retried or redirected to another processor.

## Running the benchmark

Use an unprivileged Linux account with Node 24, Python at `/usr/bin/python3`,
PostgreSQL 16 at `/usr/lib/postgresql/16/bin`, qpdf, Poppler and fontconfig.
Unset inherited `PG*` variables. Install root/server locked dependencies and build
the server with generation-only placeholder database URLs as described in the
[coordination benchmark](coordination-load-benchmark.md#running-a-measurement).
Install the repository-lock-selected full Chromium with Playwright, then prepare
the single renderer installation used by both paths:

```sh
mkdir -p benchmark-results/lcc-processing-tools
npm install --prefix benchmark-results/lcc-processing-tools --package-lock-only --ignore-scripts --save-exact --no-audit --no-fund @vivliostyle/cli@11.0.4
npm ci --prefix benchmark-results/lcc-processing-tools --ignore-scripts --no-audit --no-fund
node scripts/benchmark-processing-placement.mjs --output benchmark-results/lcc-processing-01
```

The source must be committed and clean. Choose a new output directory each time;
existing evidence is never overwritten. The controller accepts no service URL,
credentials, alternate workload, processor or reduced schedule. Child processes
receive explicit minimal environments and private working directories. This is
configuration/process separation, not the deployed systemd network/OS sandbox.

Outputs are `evidence.json`, `comparison.json` and `summary.md`. The dedicated
[workflow](../../.github/workflows/lcc-processing-placement.yml) runs the full
schedule at the exact PR head and retains numerical evidence even on failure.
It does not publish binaries or deploy configuration changes. A forced process
exit cannot stand in for confirmed renderer cleanup; uncertain cleanup fails the
receipt and preserves the private directory rather than deleting potentially
active workspaces.

Physical workstation measurements, network latency, browser responsiveness,
concurrent processing admission and the full LCC-12 acceptance remain separate.
