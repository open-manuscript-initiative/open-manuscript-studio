# Studio PDF processing on a workstation

The workspace print preview runs inside the browser. Open **Workspace → Print preview** to read the first page, navigate, prepare all pages and use the system print dialog to print or save a PDF. No processing module or account on a render server is needed for this path.

For automatic PDF downloads, OJS/OMP transfers with reviewed physical page ranges, or a PDF/X press package, download **workstation.mjs** from Studio's **PDF processing** dialog. Run it on the computer that opens Studio. Use Node.js 24 and the tools for the operations you need.

| Operation | Local tools |
| --- | --- |
| Render a PDF for download or transfer | Vivliostyle CLI 11.0.4 and Chromium |
| Inspect issue pages | qpdf and Poppler (pdftotext) |
| Extract articles with internal footnote links | qpdf 11 or later with JSON v2 support |
| Validate JATS 1.4 Article Authoring XML | libxml2-wasm 0.7.2 and @jats4r/dtds 0.0.10 |
| Validate EPUB locally before export | Java and EPUBCheck 5.3.0 |
| Produce PDF/X and press proofs | The Studio press toolchain, including Ghostscript 10, Python with pypdf 5 or newer, and the configured ICC output profile |

Install the pinned CLI in a local directory, then run the downloaded module from that directory. With npm:

```sh
npm install --prefix . @vivliostyle/cli@11.0.4
node workstation.mjs https://studio.openmanuscript.org
```

Use the origin shown in the Studio dialog for your installation. Set `VIVLIOSTYLE_EXECUTABLE_BROWSER` to an installed supported Chromium executable if the CLI has no browser. The processor also accepts the existing Vivliostyle, ICC and press validation environment settings. See [press configuration](https://github.com/open-manuscript-initiative/open-manuscript-studio/blob/main/docs/server/pdf-worker-environment.md).

For optional local JATS validation install the exact versions next to the downloaded module:

```sh
npm install --prefix . --save-exact libxml2-wasm@0.7.2 @jats4r/dtds@0.0.10
```

For local EPUB preflight, install the complete EPUBCheck 5.3.0 distribution and
a compatible Java runtime. Set `EPUBCHECK_JAR` to the absolute path of its JAR
before starting the workstation. If Java is not on PATH, set
`EPUBCHECK_JAVA_BIN` to its absolute executable path.

See [LCC-05 local validation](https://github.com/open-manuscript-initiative/open-manuscript-studio/blob/main/docs/architecture/local-publication-validation.md)
for limits, exact artifact receipts and the distinction from receiving-server
publication gates.

Enter the session pairing code printed in the terminal. The processor binds to 127.0.0.1:43871, accepts only the configured Studio origin and processes one job at a time. If the browser requests local network access, allow it for your Studio origin. Closing the terminal ends the session. A connection or rendering failure never retries against the Studio server. The server is available as an explicit choice for installations that provide it.

## Checking which PDF request produced a result

Pair with the updated workstation and reopen **PDF processing** to see the
current verification mode. Studio checks the job ID and SHA-256 digests of
the exact request and returned PDF for every new standard PDF render. If
verification fails, Studio discards the result. Check the pairing and tool
versions before starting a new export.

Earlier workstations still work without this extra check. To enable it,
stop the old process, download the updated `workstation.mjs`, start it and
pair again. An unknown advertised protocol blocks rendering before upload.
See the [render-pdf/1 contract](https://github.com/open-manuscript-initiative/open-manuscript-studio/blob/main/docs/architecture/pdf-compute-provider.md)
for compatibility, limits and the distinction from print validation.

## LCC-02: one processing destination for a reviewed issue

Studio captures the selected processing destination before generating the full
issue/volume PDF. Physical-page inspection and every approved article/chapter
slice use that same in-memory processing session. The source PDF is not
rendered again for individual articles. If the user changes or re-pairs the
processor, or changes the Studio API origin, the previous processing session
cannot submit another request; prepare and review a new range plan. In
particular, changing from the workstation to Studio server cannot upload the
previous local issue PDF as a side effect of extracting its pages.

The client checks the PDF media type, signature and 96 MiB size limit on
rendered and extracted artifacts; page evidence is limited to 16 MiB and must
contain a consistent physical page count (1–2000) and string entries. This
is a transport sanity check, not independent PDF or PDF/X conformance.
The worker checks physical page counts with qpdf. It keeps DOI links and
restores Chromium's named footnote targets when the link and destination
both fall inside the article. It maps target pages to the new PDF and
preserves the original coordinates. Links to other articles cannot jump
outside the extracted file. Review any notes crossing an article boundary
before transfer. Install qpdf 11 or newer and rerun the dependency check
if extraction is unavailable while inspection still works.

Build and
derivation manifests retain artifact and parent PDF digests; processor
credentials remain in memory and are not written into the manifests.

Automated browser regressions use controlled processor responses to check
the complete issue-to-slice transport, explicit selection changes, exact
parent PDF bytes, malformed output and zero remote processing calls.
Actual renderer/qpdf/Poppler and platform acceptance remain separate.

The review and transfer steps still use Studio's existing publication workflow. Page ranges and PDF hashes refer to the finished PDF. Only final publication artifacts go through the existing transfer process. PDF/X validation status and optional press functionality depend on the workstation's tools, profile and validation settings.

## LCC-03: local PDF/X and proof production

The workstation performs the same press pipeline as the isolated server worker:
Vivliostyle/Chromium, Python/pypdf preparation, Ghostscript PDF/X-4 or PDF/X-1a
conversion, page-box normalization, structural inspection and configured
independent validation. Choose the output condition and supply the matching
local CMYK ICC file and SHA-256 pin. A successful structural inspection does
not constitute independent ISO PDF/X validation or printer approval.

Configure the workstation process environment (not document settings):

| Variable | Purpose |
| --- | --- |
| `PRINT_PYTHON_BIN` | Python executable with pypdf available |
| `PRINT_GHOSTSCRIPT_BIN` | Supported Ghostscript 10 executable |
| `PRINT_ICC_FOGRA51` / `PRINT_ICC_FOGRA51_SHA256` | Absolute local ICC path and exact SHA-256; equivalent pairs exist for FOGRA52, FOGRA39 and PRINTER_CMYK |
| `PRINT_PDFX_VALIDATION_POLICY` | `optional` or `required` |
| `PRINT_PDFX_VALIDATOR_BIN` | Absolute path to a compatible independent validator adapter; required policy fails closed if missing |
| `PRINT_PARTIAL_PREFLIGHT_BIN` | Optional separate partial preflight adapter |
| `PRINT_PROOF_BIN` | Absolute path to the compatible installed proof helper; default retains the existing Linux installation path |
| `PRINT_PROOF_ENABLED` | Explicit opt-in for automatic proofs |
| `PRINT_OVERPRINT_COMPARISON_ENABLED` / `PRINT_MONITOR_PROOF_ENABLED` | Optional comparison and monitor proof |
| `PRINT_SOURCE_GAMUT_ENABLED` / `PRINT_SOURCE_GAMUT_MAP_ENABLED` / `PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED` | Optional advisory source gamut features |

Install the tools and profiles before enabling the corresponding features.
Changing an executable path does not install its dependencies or establish
cross-platform support. The local process runs under the user's OS identity;
do not run it as administrator/root. Local parsing is not equivalent to the
production systemd network sandbox. Continue to use the existing bounded
subprocess and input validation, and assess workstation OS containment.

A verified press PDF and its optional retained source PDF are associated with
their original processor in memory. All subsequent automatic CMYK separation,
overprint, monitor ICC and source gamut operations use that same session.
Changing or re-pairing the processor invalidates further proof requests for the
previous preview; prepare a new preview to use another processor. An unbound
PDF cannot start an automatic proof request. Local errors never cause silent
remote retries. Manual proof imports remain available.

The final ZIP is built locally from the exact verified preview PDF and the
captured report, with no new renderer request. Existing verified artifacts may
still be saved after a processor selection changes. The temporary source PDF
and processing credentials are not included in the archive. Press responses
are bounded during streaming before parsing.

The new browser tests cover routing and transport for both PDF/X targets
using synthetic reports. Real Ghostscript, ICC, proof helper, physical-device
and independent-validator acceptance remains separate; no ISO certification
is asserted by these tests.

### Inspect the independent-validator connection

**Integrations → Print validation** uses this same selected workstation and
its temporary pairing. **Check connection** inspects the configured full
validator without sending manuscript or PDF content. **Check test specimen**
explicitly runs an approved, pinned PDF already installed by the operator on
that workstation. The supplied callas adapter supports these operations in
addition to the existing three-argument production contract.

An available engine/version is not a license or PDF/X conformance claim, and a
passing specimen does not validate the current publication. Processor, account
or server changes invalidate the displayed connection evidence. No failed local
probe or sample is retried on a remote processor. See the
[connection and sample setup](../docs/architecture/press-validation-integration.md)
for approved profile/sample pins, the concrete Linux bridge and real acceptance
requirements. The general dependency inventory below remains separate from
these explicit validator checks.

## Magyarul

A **Munkaterület → Nyomtatási előnézet** a böngészőben tördel. Az összes oldal előkészítése után a nyomtatási párbeszédablakban PDF-ként is menthető a lapszám.

A közvetlen PDF-letöltéshez, az OJS/OMP-átadáshoz és a nyomdai csomaghoz töltsd le a **workstation.mjs** fájlt a **PDF-feldolgozás** ablakból. Az asztali gépen indítsd el Node.js 24-gyel, a fenti paranccsal és a saját Studio-példányod címével. A terminálban kapott munkamenetkódot másold be a Stúdióba. Az oldalak vizsgálatához qpdf és Poppler szükséges. A cikkek külön mentéséhez legalább 11-es verziójú, JSON v2-t támogató qpdf kell. A cikken belül maradó lábjegyzethivatkozások a külön PDF-ben is a jegyzethez ugranak. Átadás előtt ellenőrizd a cikkhatáron átnyúló jegyzeteket. A nyomdai PDF/X-hez a helyi gép ICC-profilját és nyomdai eszközeit kell beállítani. A böngészős előnézethez ezek telepítése elhagyható.

## LCC-08: explicit dependency inventory and installation recipe

In the processing dialog, download the **Exact npm dependency recipe**
(`package.json`) alongside `workstation.mjs` into a trusted new directory.
The recipe pins the three direct npm dependencies required for the local
renderer and JATS checks. It is not a distributable runtime or a complete
SBOM. Generate and review the transitive lockfile and its licenses on the
target platform before installing. An example operator-controlled sequence:

```sh
npm install --package-lock-only --ignore-scripts
# Review the resolved lockfile, licenses, integrity entries and install scripts.
# Only after approval:
npm ci
```

Install any Chromium and native CLI dependencies required by the selected
workflow separately. No dependency installation or tool updates are triggered
by the Studio app. Keep the approved lockfile and executable digests with
the local installation.

After pairing (or entering a session code), choose **Check local
dependencies**. The authenticated loopback agent checks qpdf and Poppler CLI
presence, the exact Vivliostyle CLI version, exact JATS package versions and the
configured EPUBCheck CLI version. The report uses fixed states only, and
includes the Node major-version compatibility result. There are no manuscript
bytes, provider credentials, local paths, raw process logs or remote requests
in the report. An older processor may not implement this optional endpoint;
ordinary pairing remains backward compatible. A busy agent rejects discovery
rather than running it concurrently with a document job.

The report is an advisory prerequisite check, not an actual render or
publication validation. In particular it cannot establish Chromium launch,
font fidelity, JATS DTD execution, exact ICC/profile integrity or PDF/X
conformance. Press conversion and proofs are explicitly not checked yet.
Failures do not switch the selected processor or authorize remote work.

### Redistribution / signed updates (open)

Do not redistribute the operator-installed runtime or npm/native dependency
tree solely on the basis of these direct version pins. Review the exact
transitive package lock, all license notices, Node/Chromium distribution
terms, qpdf/Poppler, Ghostscript, Python libraries, EPUBCheck/Java and ICC
profile redistribution conditions separately for each platform. Require a
signed artifact manifest with hashes and approved license evidence, install
and rollback verification, and the existing signed application release gate.
This increment does not publish or sign an additional dependency binary.

The separate [LCC-08c dependency review workflow](https://github.com/open-manuscript-initiative/open-manuscript-studio/blob/main/docs/architecture/workstation-dependency-evidence.md) generates unsigned, platform-specific npm lock/SBOM/license evidence for operator review. It does not publish or install a runtime.


## Local resource admission (LCC-08r)

The local processor admits one job at a time, including the authenticated
capability probe and bounded response delivery. Dependency checks are serial.
Before accepting a document body it checks Node's OS-aware available memory
estimate against a reserve plus twice the body length. The estimate can include
reclaimable memory where the runtime supports it. Before allocating the contiguous copy it checks again against
the reserve plus the body length. Existing operation-specific input limits
and subprocess deadlines still apply. Response delivery has a 120-second
limit; that limit is not a rendering deadline. Pairing itself remains
available under memory pressure.

The default reserve is 256 MiB. A local operator can set
`OMI_WORKSTATION_MIN_AVAILABLE_MIB` to an integer from 128 to 16384 before
launching the processor (or Studio's native desktop process). A malformed
value prevents startup. Manuscripts, remote servers and WebView IPC cannot
set this policy. Low memory returns HTTP 503 with the fixed
`WORKSTATION_LOW_MEMORY` code; no raw hardware statistics or automatic
server fallback. Close other applications or retry with a smaller document.

This is best-effort admission, not a hard aggregate memory limit, CPU quota,
disk-space reservation or guarantee that Chromium or other tools will finish.
Free memory can change and external tools can allocate more than the input
size. Physical performance and containment tests remain necessary.


## Local resource report and profiles (LCC-08s)

In PDF processing settings, explicitly request **Check local resource usage**
using the current pairing or the entered session code. The authenticated
loopback GET /resources returns only fixed numeric fields, the current
admission profile and busy state. It is available even while another job is
running or memory admission is blocked; it never starts a publication job.
The report is a snapshot, not an automatically refreshed monitor. The only
attempt history retained is the last ended admitted document operation or
dependency check (including failed attempts), in process memory until the
next attempt or process exit. No file names, paths, document identifiers,
raw error messages, persistent logs or remote telemetry are included.

Available memory is the same conservative estimate used for admission;
logical parallelism is Node's availableParallelism(), not host CPU usage.
Elapsed time covers the admitted attempt including response delivery; CPU
time is the Node process user + system delta, and resident memory is a
point-in-time Node RSS measurement (not peak job memory). These measurements
exclude external tools such as Chromium and Java, and are not an aggregate
process-tree resource measurement or a performance benchmark.

Before starting the workstation or Studio, the local administrator may set
`OMI_WORKSTATION_RESOURCE_PROFILE` to `conservative` (512 MiB reserve),
`balanced` (256 MiB, default) or `compact` (128 MiB). The explicit bounded
`OMI_WORKSTATION_MIN_AVAILABLE_MIB` setting overrides the profile's reserve
and is reported as `custom`. Restart is required to change these settings.
All profiles retain the same one-job limit and existing document/output/time
bounds; compact reduces the admission reserve, not actual memory use.
Invalid values fail startup. No WebView or remote server can set the policy.
The resource report does not authorize shared processing. No automatic
server fallback is added.


## Adaptive local scheduling (LCC-08u)

Before starting an admitted document operation or dependency check, the
workstation samples aggregate OS CPU idle/total counters over 250 ms.
Two consecutive samples at or above the local threshold reject the new
operation with HTTP 503 and the fixed `WORKSTATION_CPU_PRESSURE` status.
A short spike alone does not reject the operation. Memory is rechecked
after sampling before allocating the contiguous body or starting tools.
One request retains the existing admission slot while sampling; no
background job, indefinite queue or automatic retry is created.
Pairing and explicit resource reporting remain available during pressure.

The default CPU admission thresholds are 75% (conservative), 90%
(balanced or custom memory reserve) and 95% (compact).
`OMI_WORKSTATION_CPU_BUSY_PERCENT` overrides the threshold with a local
integer from 50 through 100. Exactly 100 disables only CPU admission;
memory checks and all existing hard request limits remain active.
Restart the local processor to change settings. If OS CPU counters are
unavailable or inconsistent, CPU sampling is advisory and does not
block processing; mandatory memory admission still applies.

The standalone workstation entry point also attempts to lower its own
OS scheduling priority to below-normal (low for conservative), never
raising an already lower priority. The authenticated resource snapshot
reports the configured CPU threshold and whether the Node priority
change was verified. The shared server and importing tests are not
reprioritized. This is not a CPU quota or a guarantee about external tool
priorities or editor latency. Already running jobs are not interrupted
because CPU pressure rises, and no server processing is authorized.
Actual responsiveness, macOS reclaimable memory behavior, and inherited
tool scheduling require platform validation.

The functional candidate smoke explicitly disables CPU admission to avoid
unrelated hosted-runner contention. Deterministic policy tests cover
sustained and transient CPU pressure, memory rechecks and explicit local
recovery. Artifact tests still require memory admission and distinguish
resource rejection from source validation.


## Opt-in local queue and user priorities (LCC-08v)

The publication export panel and PDF processing dialog offer **Local
processing queue**. Enable it explicitly in the current Studio tab.
Disabled by default, it keeps the original immediate-or-busy behavior.
The queue can pause new starts, resume, elevate an individual waiting
operation, cancel one waiting request or cancel all waiting requests.
High-priority waiting operations run first, FIFO within each priority.
Pausing or changing priority does not interrupt an active operation.

The queue accepts at most four waiting operations, at most 128 MiB of
estimated request bytes in total and at most 90 seconds of waiting per
operation (an existing caller deadline may expire earlier). Strings are
budgeted conservatively; mutable buffer inputs are copied within the
bound. Unbounded streaming or opaque inputs are not queued. The
scheduler itself stores only fixed operation categories, local sequence
numbers, priorities and byte counts, never request bodies, credentials
or file names. Waiting callers retain their already prepared input in
the tab's memory. Nothing is transmitted until admission.

Each local transfer retains its slot through response stream completion,
cancellation, or a 120-second response-delivery timeout starting at
response headers. The underlying workstation still independently
enforces one job at a time, memory admission, CPU pressure checks and
operation deadlines. A transport release is not proof that external
tools have stopped. Cancellation of a waiting operation prevents its
transmission; cancelling waiting operations does not terminate an
already running processor or its external tools.

A changed processor selection or package generation cancels waiting
requests and invalidates their captured leases. Requests are checked
again immediately before transmission. No request is retried or
transferred to the server automatically. Shared-server operations do
not use this queue. A second tab, another client or a previously
aborted transport may still occupy the workstation; a busy or
resource-pressure rejection is not automatically queued/replayed.
The queue is not persisted and is not shared across tabs or devices.
No background polling, disk spooling or remote scheduler is added.

Regression coverage includes queue limits, priority and pause ordering,
cancellation, stale destination, immutable request capture, stream
completion/abandonment and browser transport no-upload boundaries.


## Workstation-wide admission reservations (LCC-08w)

A compatible paired processor advertises the optional queue protocol in
the existing v1 handshake. When the user enables the local waiting queue,
the tab's next transfer first sends an authenticated, body-free reservation
request to the same loopback processor. No document, filename, operation
path, or remote destination is included in this request. The processor
coordinates paired clients across tabs and Studio instances sharing its
origin and session. It retains at most eight waiting reservation requests,
in FIFO order, for up to 90 seconds each. Per-tab high/normal priority
remains local; it does not let a tab jump ahead of another client's
already submitted reservation.

A free slot grants a random, single-use permit for ten seconds. Only the
paired caller bearing that permit may take the reserved slot. Direct
legacy requests and dependency checks cannot bypass pending reservations.
The publication POST retains the existing route, media type, size,
memory/CPU and job deadline checks. The processor consumes the permit
before starting the admitted operation; replayed and expired permits
are rejected. An unused permit may be explicitly released and expires
even if a tab or network connection disappears. Pending disconnected
requests are removed. A failed operation is not replayed.

The tab retains its existing four-item/128 MiB/90-second local wait
bounds; waiting for the shared permit is a separate bounded phase.
Existing caller deadlines can expire earlier. Cancel one/all waiting
jobs, cancel a permit wait, disable the queue, or change the destination
to abort the unadmitted request. Once the document has been submitted,
queue cancellation does not kill a running tool. Pause applies to new
tab dispatches, not a reservation already submitted to the workstation.
The resource report optionally includes only aggregate waiting count
and whether an unused permit exists, not tokens or identities.

Older processors without the advertised extension use the existing
per-tab scheduling. Shared-server operations do not use either local
queue. No persistent spool, background polling, automatic fallback or
new remote compute authority is introduced. This is not a distributed
queue across separate workstations or unrelated Studio origins.

The previous press-proof regression is fixed by cancelling rejected
response bodies so that the local tab slot is released on error, not
held until delivery timeout. CI includes the existing proof transport
regressions, workstation reservation protocol tests and the browser
negotiation test.


## Active local operation cancellation (LCC-08x)

The local queue controls now expose **Cancel active operation** separately
from **Cancel waiting jobs** and **Cancel permit wait**. It aborts only the
current tab's document HTTP request or response stream. This does not change
the selected destination, cancel another client's job, or authorize a
server-side retry. The per-tab transfer may be released as soon as its
transport ends; the workstation's single-job admission remains authoritative.

On a compatible workstation, premature response close requests cooperative
cancellation scoped to that admitted attempt. The worker prevents subsequent
PDF subprocess stages, subsequent dependency probes, and entry into the JATS
validation stage after cancellation is observed. An already-running tool
is allowed to drain within its existing completion/timeout policy. Its
enclosing asynchronous cleanup must settle before the workstation grants
the next reservation. A cancelled attempt does not deliver a successful
publication result. The authenticated resource snapshot reports
`cancellationPending` while the slot is still occupied by a cancelled
attempt. There is no global cancellation by PID or document name.

A synchronous WASM/JavaScript operation may not observe cancellation until
it yields to the event loop. This is not a new process-tree kill mechanism:
the existing subprocess timeout behavior and its platform-specific limits
are unchanged. In particular, detached descendants or a timed-out tool
whose cleanup is unverified cannot be certified stopped by this feature.
An older workstation may continue processing after the client disconnects.
No automatic retry, remote fallback, persistent cancellation history or
new shared-server cancellation policy is introduced.

Regression tests exercise a real subprocess draining to completion, the
prevention of subsequent stages, retained HTTP admission through asynchronous
cleanup, and isolated tab-transfer cancellation with a subsequent job.


## Cleanup verification and recovery gate (LCC-08y)

The local processor now latches a recovery-required state if an external
tool times out, a child reports a post-spawn error, or removal of a
temporary publication directory fails. The latch is independent of the
outer stage's error translation: swallowing an optional proof or probe
error cannot convert uncertain cleanup into success. It stops subsequent
tool stages, revokes outstanding admission grants, rejects pending
reservation requests and refuses new local jobs and dependency probes.
The running attempt still awaits its existing cleanup path. Pairing and
read-only resource diagnostics remain available, including the fixed
`recoveryRequired` flag. Clients receive HTTP 503 with
`WORKSTATION_CLEANUP_UNVERIFIED`; no remote retry is authorized.

An ordinary cooperative cancellation with successful stage completion
and cleanup does not set this latch. The latch belongs to the current
worker lifetime and cannot be reset via HTTP. Restarting is not proof
that abandoned children or files were cleaned up: an operator must
verify that all relevant tools have stopped and that temporary files
can safely be removed before restarting. No guessed PID termination,
automatic restart, persistent spool, or blanket temporary-directory
deletion is performed. Shared server invocations do not acquire this
local recovery latch.

The native desktop adapter also waits for confirmed quiescence of its
owned Windows Job Object or its Unix process group before treating
shutdown as complete. A failed native stop retains the owned handle and
signed-store lease for retry; losing a handle without confirmed cleanup
blocks subsequent starts in that Studio session. Unix process-group
verification is not proof of containment of detached/reparented children.
Per-job kernel containment and physical multi-platform termination
acceptance remain separate release gates.


## Per-attempt execution workspace (LCC-08z)

Each admitted local publication operation or dependency check receives a
new private temporary directory with its own `tmp` and `cache` children.
PDF rendering, press conversion/proofs, PDF import/page operations and
EPUB validation create their stage directories inside this workspace.
The same in-memory admission/cancellation scope owns the workspace.
The root is removed before successful response delivery or the next
admission; normal cancellation follows the same awaited cleanup path.

Child tools inherit the existing environment allowlist and installed
runtime/font discovery, but TMP, TEMP, TMPDIR and XDG_CACHE_HOME are
scoped to the current attempt. An explicitly configured stage-local
TMPDIR is preserved only when it is an owned stage of that attempt.
The Studio process environment and working directory are not changed.
Tools may ignore those variables or access other files as the same
OS user: this is filesystem and environment separation, not a kernel
sandbox, per-job process containment or a network policy. Font/cache
rebuilding may have a performance cost and needs platform acceptance.

When tool termination or cleanup cannot be verified, the remaining
owned workspace is retained, potentially including manuscript data.
No other jobs are admitted in that processor lifetime. An operator must
verify that relevant tools have stopped before inspecting and safely
removing abandoned `omi-workstation-job-*` directories in the local
OS temporary location. The worker does not sweep existing directories,
accept cleanup paths from manuscripts, or delete uncertain remnants
automatically. No workspace path or contents are included in resource
reports. Hosted/isolated worker calls outside the local attempt scope
keep their existing stage locations and environment.

Regression tests exercise distinct roots, real subprocess environments,
ordinary completion and cancellation, unowned-path rejection, retention
after uncertain cleanup and cleanup before the next HTTP permit.
