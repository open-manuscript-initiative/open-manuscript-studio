# Local-first computing review, 14 December 2026

[Program #1391](https://github.com/open-manuscript-initiative/open-manuscript-studio/issues/1391)
covers thirteen workstreams. The reviewed main revision is
[f8a456b](https://github.com/open-manuscript-initiative/open-manuscript-studio/commit/f8a456be3f5502d1a354b8a5ae16c84f9321213c).
Its tree matches the [tested PR head](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/49207495529)
at 7579492. The benchmark driver correction accompanying this review is
a subsequent change.

Local preview and paired processing can keep manuscript processing off
the Studio API. Authentication, collaboration, persistence and authorized
publication still use trusted services. Keep the program open for the
acceptance work below. No release criteria or deployment defaults change
as a result of this review.

## Scope by workstream

| Workstream | Verified behavior or implemented boundary | Remaining acceptance |
| --- | --- | --- |
| [01 Preview](vivliostyle-pdf-artifacts.md) | The offline issue test counted 152 notes on 90 pages, checked eight opening DOI targets and observed zero render requests. | Check facing-page furniture, note continuity, image coverage and multilingual volumes on supported physical platforms. |
| [02 Local PDF](pdf-compute-provider.md) | Paired rendering, page inspection, ordered slices and per-artifact provenance. Legacy peers lack job digests. | Compare parent and sliced files for actual links, fonts and chapter ranges on long reference publications. |
| [03 Press](../print-production.md) | Both PDF/X-4 and PDF/X-1a have local routing and proof tests. The independent validator connection is separately configured. | Collect independent reports tied to each exact reference PDF and profile. A connection test cannot certify an artifact. |
| [04 Import](local-pdf-import.md) | Bounded local qpdf/Poppler reconstruction with review and explicit hosted upload. | Check complex columns, figures and tables against originals. Scans require a separate OCR path. |
| [05 Validation](local-publication-validation.md) | Pinned JATS validation and optional local EPUBCheck. Receiving systems retain their authority. | Compare real valid and invalid packages across operator tool installations and staging destinations. |
| [06 Images](local-image-processing.md) | Original byte checks, bounded metadata inspection and screen renditions. | Validate print resolution and profile preservation on an image-rich issue. Header detection alone cannot establish color accuracy. |
| [07 Workers](local-compute-workers.md) | Off-thread raster work, cancellation and bounded queues with local recovery. | Measure responsiveness and peak memory during real low-memory and interrupted jobs. |
| [08 Native](native-workstation-adapter.md) | Capability discovery, signed-store and process lifecycle controls on supported platforms. | Verify approved dependency bundles, installation, upgrade, rollback and process cleanup on packaged builds. |
| [09 Scheduling](local-compute-performance.md) | Queue backpressure, memory-sensitive admission, bounded reads, sequential extraction and stale-result rejection. | Calibrate limits on physical devices. Admission limits alone do not measure total process memory. |
| [10 Offline](vivliostyle-pdf-artifacts.md) | Open-tab offline printing and an opt-in restartable read-only reader. Optional reuse retains one local PDF for at most 120 seconds. | Full editing after a cold start is outside the reader. Detect external font and tool changes before claiming automatic cache invalidation. Until then force a fresh render after changes. |
| [11 Server policy](server-compute-policy.md) | Coordination-only mode denies standalone processing. Default server configuration still allows shared processing. | Check the actual deployment configuration and audit processing traffic during local exports. Operator permission and client selection are separate. |
| [12 Load](combined-coordination-processing-benchmark.md) | Real coordination, processing and revision tests have separate evidence below. | Repeat across separate hosts with representative devices, network conditions and production-like data before sizing a VPS. |
| [13 Providers](pdf-compute-provider.md) | Verified local and reference HTTPS workflows, personal native export and an offline institutional simulation. | Physical device checks and independent provider interoperability. Defer live institutional testing until staging exists. Native institutional export is simulation-only. |

## What the measurements establish

The [offline regression](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/49207495529/job/151379194667)
uses a flowing manuscript. The [placement benchmark](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/49149853058)
uses a separate 74-page fixed layout with eight article ranges and 152
synthetic note markers. Its two measured local renders recorded zero API
bytes in both directions. The normal shared path recorded 80,753 bytes
read and 143,137 bytes written per measured render.

The following historical results come from revision 26e8262, before the
driver correction. The [coordination runs](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/49149853077)
reached all requested actor counts. The [combined run](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/49149852861)
completed nine trials and confirmed actual rendering overlapped collaboration
in all six rendering trials. Each cell below shows API bytes read / written,
excluding WebSocket and processor traffic.

| Protocol actors | Coordination only | Local render | Shared render |
| ---: | ---: | ---: | ---: |
| 20 | 6,300 / 26,359 | 6,300 / 26,359 | 87,053 / 169,496 |
| 50 | 15,750 / 65,899 | 15,750 / 65,899 | 96,503 / 209,036 |
| 100 | 31,500 / 131,799 | 31,500 / 131,799 | 112,253 / 274,936 |

The local and baseline API traffic matched in each cohort. Each rendering
trial ran one PDF job alongside the actors. All processes shared a Linux
host with one observation per arm. These counts cannot predict simultaneous
render capacity or production CPU savings.

The [two-browser revision test](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/49204911492)
at 96a72d0 completed three renders per placement, suppressed stale delivery,
verified persisted state and recorded zero local versus three shared API
processing requests.

## Regression and follow-up

A socket deadline could fire before the driver's polling guard and be
classified as a generic HTTP failure. The accompanying fix distinguishes
socket timeouts from connection refusals without changing retry counts,
deadlines, or routing. Run the focused regression on Linux with
`python3 -B -m unittest discover -s tests -p test_lcc_processing_driver.py`.

Before release, retain the exact build, OS, tool versions, source and output
digests, traffic counts and observed failures for each physical test. Use
non-confidential fixtures. Stage OJS and OMP handoffs without publishing.
Keep independent print validation and any later institutional acceptance
separate from local simulation evidence.
