# Coordination during PDF processing (LCC-12c)

LCC-12c runs real authenticated collaboration while one actual PDF is rendered.
It extends the [coordination workload](coordination-load-benchmark.md) and
[processing placement comparison](processing-placement-benchmark.md) with a
matched coordination-only baseline and an explicit proof of execution overlap.
The benchmark uses the production Studio API, Hocuspocus authorization and state
store, PostgreSQL, paired workstation, Unix-socket worker and rendering tools.

## Fixed arms and independent documents

For each cohort, the benchmark runs three fresh arms. Their order rotates:

| Protocol actors | First arm | Second arm | Third arm |
| ---: | --- | --- | --- |
| 20 | Baseline | Shared PDF | Local PDF |
| 50 | Local PDF | Baseline | Shared PDF |
| 100 | Shared PDF | Local PDF | Baseline |

The **baseline** performs collaboration without rendering. The **shared** arm
sends one PDF request through the same API process that serves the collaboration
tickets; its separate worker receives the HTML over an owned Unix socket. The
**local** arm renders through a paired loopback workstation while its API runs
in coordination-only mode. In every arm, the actual API and Hocuspocus service
share one Node process. Two independent APIs running beside each other would not
measure this coupling.

The actors edit the existing small synthetic Y.Text document. The PDF input is
the independent fixed 74-page specimen from LCC-12b, with eight article ranges
and 152 textual note markers. **This tests coexistence of collaboration and PDF
processing, not export of the currently edited collaborative revision.** It
does not establish publication consistency between those two documents.

There are nine measured collaboration arms. Each rendering arm performs one
verified warmup and one measured render: six warmup PDFs and six measured PDFs
in total. There are never 20, 50 or 100 simultaneous PDF jobs. Each cohort is a
set of real protocol actors in one Node driver, not a set of browser instances
or physical workstations.

## Fresh state and warmup

The controller owns one new PostgreSQL 16 cluster and nine distinct pairs of
application/identity databases. Every arm migrates fresh schemas and registers
its own accounts through the production registration service. The same fixed
document, membership roles and edit markers are seeded in each arm. Random
credentials remain private process inputs.

Each rendering arm starts its worker and a temporary API for one full warmup.
After the warmup PDF passes independent verification, that API is shut down and
both Prisma pools disconnect. Database counters are then sampled through the
separate administration database, and a fresh API starts the actual cohort.
This excludes warmup database work and avoids retaining a warm shared API but
a cold local API. The worker remains alive across its two requests; each real
render still launches its normal rendering processes.

The baseline also starts a fresh API after its disconnected database baseline.
All arms include the same real ticket issuance and initial synchronization
before their first edit wave. Filesystem, font and operating-system caches are
not reset. Rotated ordering and fresh databases do not eliminate host noise or
establish identical cache state between arms.

## Causal overlap proof

Every client first authenticates, obtains its own connection ticket and verifies
the exact initial document. Once all actors have synchronized, the server
requires the complete cohort of document connections and attaches a passive
observer to the actual loaded Y.Text. This observer never changes authorization,
document contents, broadcast hooks or persistence.

For a rendering arm, the controller then starts the real PDF request. The worker
observes entry into its existing production executor, invokes that executor
exactly once with the unchanged arguments, and reports entry without awaiting
an acknowledgement. It never sleeps or pauses rendering to manufacture overlap.
The local factory's default executor remains unchanged; the benchmark uses its
exported alias only to observe the real call.

```mermaid
sequenceDiagram
    participant C as Controller
    participant P as PDF processor
    participant A as API and collaboration
    participant U as Protocol actors
    U->>C: All actors synchronized
    C->>A: Watch first edit wave
    C->>P: Submit real PDF job
    P-->>C: Production executor entered
    C->>U: Release first edit wave
    U->>A: Concurrent authenticated edits
    A-->>C: All expected edits accepted
    A-->>U: Broadcast document updates
    U-->>C: All actors converged
    C->>P: Confirm the same invocation is active
    P-->>C: Active confirmation
    P-->>C: Invocation settled
    C->>C: Verify returned PDF independently
    C->>U: Release later edit waves
```

Completion requires all of the following observed events in causal order:

1. All actors are ready, with one successful connection attempt each.
2. The real production executor enters its one invocation.
3. The controller releases the first edit wave.
4. The server integrates every expected first-wave marker, and every client
   converges to the complete wave. These two observations may reach the
   controller in either order.
5. After both observations, that same worker invocation confirms it is still
   active. A different, already settled or repeated invocation cannot qualify.
6. The executor settles successfully and the returned PDF passes independent
   verification for 74 pages and all 152 ordered note markers.
7. The controller releases the later edit waves.

The receipt records controller-observed event ordinals and independently
reported actor counts. It does not subtract unrelated process clocks to invent
an overlap duration. Executor duration includes the work inside the actual
production delegate: validation, staging, rendering, reading output and internal
cleanup. HTTP/admission work and the local outer workspace/cancellation wrapper
are outside that delegate span. It is not an exact Chromium CPU-activity window.

If the renderer finishes before the complete first wave is accepted and
converged, the arm fails. It is not retried, rerendered, slowed down or silently
treated as overlapping. This makes the test sensitive to a genuinely missed
overlap, including on an unusually fast renderer or a heavily delayed cohort.

## Edit schedule and recovery

The existing three edit waves retain their nominal offsets of 0, 8 and 16
seconds. The clock for those offsets begins after the ready gate is released.
Every actor performs its edit in the same event-loop turn, before the driver
awaits incoming updates.

The first wave is the overlap observation. After its measured convergence time
is finalized, the driver waits until PDF verification is complete before
continuing. The later waves therefore occur at or after their nominal offsets
and after processing completion. They provide recovery observations; an extended
wait is retained in their actual offsets, not hidden inside convergence latency.
The baseline uses the same gates and schedule, with no processor to wait for.

The coordination driver's existing 120-second deadline remains in force. A
failed or expired cohort cancels its PDF driver. The PDF driver also retains its
independent 240-second bound. The complete nine-arm invocation has a 20-minute
controller deadline. None of these limits can be enlarged or bypassed with CLI
arguments.

## Measurements and interpretation

The full API/collaboration window includes ticket requests, synchronization,
three edit waves, persistence verification and connection drain. The controller
also records the aggregate Node client driver's CPU/RSS and the database counter
deltas after both application pools disconnect. These counters are not database
CPU usage or SQL query counts.

Each actual render additionally uses LCC-12b's separate Linux process-tree
samples for the selected API and processor. The rendering window ends before
independent qpdf/Poppler verification. Its CPU deltas are observed lower bounds;
its RSS is a sampled sum that may count shared pages more than once. Partial
process/workspace scans remain explicit. Full-window API metrics and nested
render-window API samples describe overlapping observations, not additive costs.
Independently sampled API and renderer RSS peaks are never added into a claimed
simultaneous machine peak.

All arms legitimately generate API and WebSocket traffic. Completed baseline
and local arms require the cohort's real ticket requests and **zero publication
processing requests at the API**. A completed shared arm additionally requires
one policy request and one PDF request. Worker traffic and the exact PDF body
sizes are validated separately. Socket counts include their transport framing;
body sizes and socket totals must not be added together. Baseline processor
measurements are absent by design, represented as `null` rather than invented
zero measurements.

The summary compares the three arms within each cohort and retains all three
edit-wave timings. There is only one observation per cohort/arm. No percentile,
statistical significance, speedup threshold or maximum-user capacity is inferred.

Both processing placements run on the same Linux host as the API and drivers.
They therefore still compete for that host's CPU and memory. This topology
proves routing, actual operation overlap and reproducible process accounting;
it does not emulate moving computation to separate physical client hardware or
measure the capacity reclaimed on a production VPS. WAN latency, browser input
responsiveness, per-device client memory and GPU usage remain unmeasured.

## Running and reviewing evidence

Use the unprivileged Linux environment and pinned renderer setup documented for
[LCC-12b](processing-placement-benchmark.md#running-the-benchmark), with a clean
committed source tree. Root/server dependencies must match their lockfiles and
the server must be compiled. Run:

```sh
node scripts/benchmark-combined-load.mjs --output benchmark-results/lcc-combined-01
```

The only CLI option selects a new output directory. Existing evidence is never
overwritten. The workflow at
[lcc-combined-load.yml](../../.github/workflows/lcc-combined-load.yml) checks out
the exact PR head, runs the prior and new contract tests, then executes all nine
arms. It retains `evidence.json`, `comparison.json` and `summary.md`, including
valid partial observations on failure.

Source commit, repository lockfiles, renderer dependency lock, browser/verifier
identities and selected font hash bind the evidence. Strict nested schemas
exclude credentials, endpoint paths, raw manuscript/PDF bytes, logs and arbitrary
child output. Success also requires confirmed API, worker, client, driver and
PostgreSQL shutdown. An unconfirmed worker exit does not authorize removal of
potentially active temporary workspaces.

LCC-12c remains bounded synthetic evidence. Physical-platform acceptance,
concurrent rendering admission, live-revision export fidelity and complete
LCC-12 acceptance are separate work.
