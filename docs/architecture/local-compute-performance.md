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
