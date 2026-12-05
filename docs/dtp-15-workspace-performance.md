# DTP-15 — Workspace performance and regression measurement (first slice)

The publication canvas is memoized using stable callbacks and display-option
objects so that unrelated workspace state changes need not render the canvas.
Fixed-scale print and responsive HTML no longer observe the stage width for
fit scaling; fit mode coalesces resize deliveries using animation frames.
Real changes to the manuscript, styles, context, zoom or measured geometry
still invalidate their existing layout paths.

Visible page headers and inserted-page lookups use memoized indexes rather
than repeated linear scans. The existing worker, incremental pagination,
virtualized page guides, measured-line caches and memory budget remain intact.

The canvas exposes local, content-free DOM diagnostics: layout pass count,
completed layout count, and last completed pass duration (milliseconds).
These are per mounted canvas, not production telemetry, and do not include
the entire opening/export pipeline. Cancelled passes can outnumber commits.

The browser regression uses a synthetic 300-paragraph document in facing-page
mode, above the existing large-document block threshold, switches to 75%
zoom, and checks that opening and closing workspace settings, preset changes,
left dock placement, resizing and scrolling do not add layout passes.
It attaches before/after counters to the test result. No hardware-dependent
absolute time claim is made. This is not a measured 200–300-page issue test;
real journal issues, fit-mode resizing, memory profiling and end-to-end
PDF performance measurements still need separate acceptance testing.

No new dependencies, document schema, export changes or network reporting.
