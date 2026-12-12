# UWS-21 numeric pagination benchmark

Run `npm run benchmark:pagination` (default 300, 2000 and 10000 blocks) or `npm run benchmark:pagination -- 300 2000`. Use Node 24 and the same machine for comparisons. Each size runs fixed and footnote layouts, seven repetitions, cold cache, identical input, late line-offset edit and full recomputation. Every result must equal the independent cold layout. Cache hits are actual object identity matches; large fixtures may exceed the default cache budget. Report median and nearest-rank p95, sampled heap/RSS deltas, page count and runtime environment. GC is requested before each sample, not timed. These are not peak memory or end-to-end browser latency measurements. Do not treat hardware-dependent durations as CI thresholds. Compare against a separately measured baseline on the same host. Browser performance validation remains separate.

## LCC-09r — Editing a paragraph across a page boundary

The footnote workloads also move character offsets at the first measured
continuation break and clone all measured blocks, as in a worker message.
The benchmark verifies that at least one break actually changes. It compares
the entire result with fresh pagination. `continuationEdit` reports the
timings and memory samples. `reusedPlacements` counts runs that retained the
previous placement array. The fixed fixture has no such break because
exactly twelve whole paragraphs fit on each sheet.

The screen paginator can retain placements, footnote fragments, section
warnings and page masters when measured lines keep their geometry and
note anchors. It maps the changed offsets to continuation breaks in both
the current layout and its saved checkpoints. This matters when a later
edit changes the height of a footnote and resumes pagination partway through
the document. A changed reference, altered line box, ambiguous offset or
changed normalized row order takes the ordinary pagination path. The cache
still observes its existing memory budget and page geometry identity.

One Linux x64 host running Node 24.24.0 produced the following seven-run
medians. Both runs used the extended benchmark. For the baseline, run the
same script with `src/components/publicationPageLayout.ts` from `639e413`.

| Blocks | Pages with notes | Baseline edit (ms) | LCC-09r edit (ms) | Placement reuse before / after |
| ---: | ---: | ---: | ---: | ---: |
| 300 | 28 | 1.10 | 0.18 | 0/7 → 7/7 |
| 2,000 | 184 | 4.04 | 1.00 | 0/7 → 7/7 |
| 10,000 | 917 | 17.05 | 2.87 | 0/7 → 7/7 |

These samples cover numeric layout after measurement. The paginator still
checks the input across the document. Browser measurement, message transfer,
painting, PDF generation and editing that changes page geometry have separate costs.

## LCC-09s — A taller footnote moves body text

The opening article has twenty short paragraphs that each fit on a single
sheet. Changing the first note from 90 to 135 layout units moves paragraph
ten from sheet one to sheet two. The next article starts on a new sheet.
The benchmark checks the move and compares the entire edited result with
fresh pagination, including every note fragment. `noteReflow` reports the
cost of this edit. `reusedTails` counts runs in which the final block
retained its earlier placement object.

The screen paginator measures the unchanged range from each end. It only
considers existing checkpoints with a matching, index-aligned remainder.
It expands lines up to one safe boundary at a time, keeping related blocks
together. Reuse requires the same page, position, accumulated spacing, note
identities and reservations, including fragments on future sheets. Styled
layouts also compare section assignments, inserted pages and page geometry.
Earlier placements, breaks and closed-page notes come from the new pass.
The paginator updates later checkpoints with that prefix and recomputes
section warnings against the revised document.

If a later edit changes the remaining inputs, if a checkpoint cuts through a
group, or if the carried state differs, pagination continues. A change to
block count or a persistent shift in measured block tops can still require
processing to the end. The existing limit of three checkpoints and the
per-canvas memory budget still apply.

Seven-run medians on Linux x64 and Node 24.24.0, using the same extended
benchmark with the paginator from `9551fba` and the revised paginator.

| Blocks | Pages with notes | Previous edit (ms) | LCC-09s edit (ms) | Last placement reused before / after |
| ---: | ---: | ---: | ---: | ---: |
| 300 | 28 | 1.27 | 0.50 | 0/7 → 7/7 |
| 2,000 | 184 | 3.78 | 2.22 | 0/7 → 7/7 |
| 10,000 | 917 | 18.81 | 9.78 | 0/7 → 7/7 |

These are synthetic numeric results for an edit that settles within the
document. They exclude browser measurement, painting and PDF generation.

## LCC-09t — Sending measured pages to the browser worker

The publication canvas measures paragraphs and lines on the main thread.
For large publications the client packs the measurements into a fresh
`Float64Array` and transfers ownership of its buffer to the worker. Block
records hold the top, height and line count. Each line uses the same three
slots for its top, height and text offset. Consecutive blocks can share
section and flow properties. Line notes use a sparse map. The worker
reconstructs the original pagination inputs, including inserted pages.
The canvas keeps its measurements so that it can finish locally if the
worker fails.

The temporary geometry buffer is limited to 8 MiB and the two maps together
to 16,384 entries. Beyond either limit the client uses the existing structured
clone request. These limits apply to the extra packing step. They do not
bound total browser memory. The retained layout cache still has a separate
budget. The worker response format and local processing policy are unchanged.

Run `npx playwright test e2e/publication-pagination-transfer.spec.ts --project=desktop-chromium --workers=1`.
The test sends both formats to the same worker with cache reuse disabled.
Each block has four measured lines, with a footnote on every twentieth
block. The test changes a line offset before each pair, alternates the order
and compares both results, including the page metrics, with fresh pagination.
It checks that the sender loses ownership of the buffer. After a warm-up pair
it records seven pairs per size in the `publication-transfer.json` attachment.

The table reports the median of three independent run medians on Linux x64
with headless Chromium 158.0.8127.0. Send time includes packing and the
synchronous call to `postMessage`. Round trip includes sending, worker
pagination and receiving the result. Times exclude DOM measurement, paint
and PDF generation.

| Blocks | Geometry bytes | Clone send (ms) | Transfer send (ms) | Clone round trip (ms) | Transfer round trip (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 300 | 36,000 | 0.5 | 0.2 | 2.1 | 1.7 |
| 2,000 | 240,000 | 3.3 | 0.4 | 12.2 | 5.1 |
| 10,000 | 1,200,000 | 32.5 | 1.5 | 70.0 | 26.3 |

For 10,000 blocks the three send medians ranged from 30.2 to 35.6 ms
with cloning and from 1.5 to 1.8 ms with transfer. Geometry bytes exclude
metadata, note heights and the reconstructed objects in the worker.
Only correctness is asserted in CI. Timings depend on the host and browser.

## Browser evidence

Run `npx playwright test e2e/publication-workspace-performance.spec.ts --project=desktop-chromium --workers=1`. The existing 300-block real editor regression attaches `workspace-browser-performance.json` to the Playwright report. Samples at initial ready, fixed-scale quiet baseline, scroll completion and final state include mounted editor/guide counts, DOM size, optional Chromium heap estimates and cumulative long-task count/total/maximum. Unsupported APIs report null. Elapsed time includes Playwright automation and polling; heap samples are not peak memory, and long tasks do not measure keypress-to-paint latency. Existing correctness and no-repagination assertions remain mandatory. Compare the same browser, viewport, build and host; no hardware-dependent threshold.

## CI evidence

The parallel `Pagination performance evidence` job runs the default six numeric scenarios, requires their equivalence assertions to pass, writes the median table to the Actions job summary, and retains the complete JSON for 30 days. It does not impose a speed or heap threshold. Production deployment requires this job in addition to the existing gates. Browser evidence is already attached to the existing smoke blob report and merged HTML report, so no additional browser run is required. Compare artifacts from equivalent hosts and builds. CI evidence is not a measured improvement against the pre-UWS baseline until that baseline has been collected.
