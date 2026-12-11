# LCC-08 — Native desktop workstation adapter (first increment)

The existing local workstation processing protocol remains unchanged. This
increment integrates its startup and pairing into the installed Linux,
Windows and macOS Studio app. Web builds retain manual pairing. Android and
iOS explicitly report that native publishing tools are not bundled.
Browser print preview remains local on supported WebViews.

## Operator installation (opt-in)

1. Install a trusted Node.js 24 runtime and verify the vendor distribution.
   Pin the SHA-256 of the actual Node executable (not the archive).
2. In a trusted local directory, install the exact versions of the tools
   needed by your workflow; see the [workstation instructions](../../local-typesetter/workstation.md).
   Download the **workstation.mjs** from the **same Studio build** into that
   directory. The native bridge requires byte-for-byte equality with its
   embedded application asset before it can launch it.
3. Set these environment variables for the desktop Studio process, using
   OS-appropriate absolute paths:
   - `OMI_WORKSTATION_NODE`: absolute path to the real node executable
     (`node.exe` on Windows).
   - `OMI_WORKSTATION_NODE_SHA256`: exactly 64 lowercase hex characters.
     On Windows, use Get-FileHash -Algorithm SHA256 and lowercase the digest;
     on Linux use sha256sum; on macOS use shasum -a 256.
   - `OMI_WORKSTATION_HOME`: absolute path to the trusted tool directory
     containing workstation.mjs and its optional dependencies.
4. Restart Studio with the operator environment. In PDF processing settings,
   select **Start local workstation and pair**. The native app verifies the
   pinned runtime and exact module, starts the process, and passes its
   ephemeral readiness code to the same authenticated loopback pairing flow.
   There is no shell command interface or automatic remote fallback. You
   can stop the Studio-owned process from the dialog. Manual pairing remains
   available for separately managed processors.

Only an operator-controlled installation is trusted. Do not configure a
directory writable by other users. The executable hash pin is not a vendor
signature; obtain the expected digest through a trusted distribution process.
The installation directory and runtime must not be modified during use.
Optional tools, fonts, profiles, native libraries and npm transitive
dependencies are not individually verified by this adapter.

## Security and lifecycle

- Native commands are granted only to the local main WebView and only on
  Linux, Windows and macOS. No generic shell plugin, filesystem permissions,
  URL selection or executable-path IPC is added.
- The process uses fixed argument positions, approved native origins, no
  inherited NODE_OPTIONS/NODE_PATH or unrelated app environment, a bounded
  readiness line and startup deadline. No secret is passed as a process
  argument, written to disk by the bridge or logged by it.
- An already-running owned process can be paired again; a cancelled initial
  start cleans up its own process only. An explicit stop and normal app exit
  reap the owned Node child. A stopped processor causes local failures, not
  remote retries. Forced termination of Studio, grandchildren and
  OS-level process containment need further platform-specific work.
- The existing authenticated loopback transport remains responsible for
  actual operations, admission limits and receipt validation. Discovering
  a configured runtime or pairing successfully does not assert availability,
  performance or conformance of individual publishing operations.

## Remaining LCC-08 release acceptance

No Node, Chromium, qpdf, Poppler, Ghostscript, Java or ICC binaries are newly
bundled by this increment. The existing pinned JS build and existing
signed-app update/release path are retained, not a new signed sidecar
distribution. A platform-specific dependency manifest/SBOM, license and
redistribution review, exact artifact pins, signed tool updates, installed
tool capability discovery and physical-device tests are separate required
work before declaring LCC-08 complete. Platform sandboxing and Store
distribution restrictions must be verified; do not claim Store compliance.

The Tauri matrix tests the native adapter's real Node child, bounded readiness,
exact byte checks and origin allowlist. It does not certify local rendering,
PDF/X or scholarly publication format conformance.

See [LCC-08c dependency review candidates](workstation-dependency-evidence.md) for the automated npm-only lock, license and SBOM evidence and offline signature verifier. Native binary packaging and release approval remain separate.

See [LCC-08d native bootstrap candidates](workstation-runtime-candidate.md) for verified official Node archive staging and real loopback bootstrap tests. No production native runtime is bundled yet.

See [LCC-08g signed package store](workstation-package-store.md) for the offline operator transaction core. The native app does not yet consume or launch these packages.

See [LCC-08h native signed launch](native-workstation-signed-launch.md) for opt-in independently verified signed-store launch and the shared lifetime lock. Builds without a compiled distribution key retain the existing manual mode.


## LCC-08o — Unix process-group lifecycle

Linux and macOS native launches create a dedicated process group before
executing the pinned Node runtime. A fixed Node preload monitors the native
parent's stdin pipe for EOF or errors and requests SIGKILL for its own
process group. The parent holds the write end for the lifetime of the
owned child; an abrupt native-parent exit closes it. Normal stop, failed
readiness and normal app shutdown signal the group from native code and
reap the leader. A non-reaping waitid probe retains the leader PID until
group signalling, avoiding a signal to a recycled process group ID.

The persistent signed-store lease stays with the owned child; if native
shutdown cannot be verified it is retained on disk for deliberate operator
review. No stale-lock expiry, remote fallback, unrelated process-name search
or generic shell IPC is added.

This covers descendants inheriting the process group, not descendants that
create a different group/session, a stalled Node event loop that cannot
react to EOF, privileged processes, kernel failure, or complete adversarial
sandboxing. Forced parent death deliberately leaves the signed-store lock
on disk. Only the leader is reaped by Studio; descendants are signalled,
not independently waited on. Windows retains direct-child cleanup pending
its separate Job Object increment. Manual standalone processors are unchanged.
The Unix regression exercises an actual Node grandchild listening on an
isolated loopback port and verifies that native stop and parent pipe EOF
close it. It is not a physical-device crash or Chromium containment test.


## LCC-08p — Windows Job Object lifecycle

Windows native launches create a private anonymous non-inheritable Job
Object with JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE and no breakaway flags.
Because stable Rust Command does not expose a suspended launch/resume
pair, the pinned Node runtime starts with a fixed, native-supplied preload
that waits for exactly one release byte followed by stdin EOF. The native
parent first assigns the process handle to its job; only then does it send
the byte. EOF without permission, an invalid byte or an assignment error
fails closed without executing the workstation entry point. The preload
removes its temporary NODE_OPTIONS override before entry, so spawned tools
do not inherit the gate. This is a gate on the trusted Node entry point,
not an atomic kernel-level suspended process launch or arbitrary binary
sandbox. A host job policy that prevents assignment is a startup error,
not permission to run uncontained.

Explicit stop, readiness failure, leader exit and normal shutdown terminate
the job and wait up to ten seconds for its active process count to reach
zero before reaping the leader. On unexpected Studio exit, closing the last
job handle terminates associated processes. An unverified native shutdown
retains the persistent signed-store lock for operator review. No automatic
lock removal, unrelated PID/name matching or server-side fallback.

The Windows-specific tests exercise the unreleased startup gate, a real
Node grandchild in the job, explicit stop and closing the last job handle.
The fixed preload was also smoke-tested in Node 22 on Linux with empty,
valid, invalid and repeated-byte input; this does not verify Windows Job
APIs, Windows process containment or the Node 24 CI matrix. Nested host jobs,
physical Windows installation and actual abrupt parent termination remain
release acceptance gates. Unix process-group behavior and its documented
limitations are unchanged.


## LCC-08t — Native-owned process resource accounting

The desktop PDF processing dialog can explicitly request native process
resources through a fixed, read-only local-main WebView command. It accepts
no PID, name, path or executable argument; only the currently owned native
workstation is measured. No background polling, persistent history,
per-process identifiers or remote telemetry. An absent processor returns
no report; failed or over-budget enumeration returns an error, not zero.
This measurement is independent of the authenticated Node resource report
and is not available for a manually paired external processor.

On Windows the owned Job Object provides cumulative user + kernel CPU time
(including exited associated processes), the active process count and the
kernel's peak job memory measurement. CPU is converted from 100-ns units to
milliseconds. Peak job memory is not current aggregate RSS or per-document
memory. The two kernel queries are not an atomic sample.

On Linux the bounded /proc stat scan uses the native clock-tick and page-size
units. On macOS bounded libproc process/task sampling uses the Mach timebase
for CPU conversion. Unix includes live members of the owned leader's group
and their live descendants, including PDF tools that create separate process
groups. It uses start ordering to avoid impossible parent relationships and
counts each sampled PID once. The non-reaped leader anchors the group;
measurements are rejected if the leader is gone. CPU time is the sum since
those processes started, not the total of all previously executed tools.
RSS is summed without deduplicating shared pages. Exited, inaccessible or
reparented descendants may be missing; process tables change while being
sampled. This is a best-effort snapshot, not containment, a hard quota or
complete lifetime accounting. No additional processes are killed by this
feature.

Native regression tests exercise live Node grandchild accounting and the
Unix ancestry aggregator, including a detached descendant, duplicate
membership and an impossible reused parent. Linux stat parsing and the
fixed desktop IPC report shape are also tested. Physical Windows/Linux/macOS
measurement accuracy and actual Chromium/Java workload benchmarks remain
release acceptance gates.


LCC-08u also handles Darwin's EPERM result when a previously terminated
process group is signalled again. The native adapter accepts this exceptional
case only if the owned leader is confirmed exited without reaping and a
bounded OS group enumeration confirms no live members. Other errors,
inaccessible members and non-quiescent groups still fail closed, retaining
the signed-store lease for operator review. It does not kill a process based
on a caller-supplied PID or assume that a permission error means success.
The existing actual grandchild/parent-EOF regression exercises the affected
path. This is group-specific verification, not proof that all descendants
that left the group are gone.


## LCC-08y — Verified owned-group shutdown and recovery gate

Linux and macOS now check the owned Unix process group after termination
and before reaping the leader that anchors its identity. Linux checks
process-group membership and state using bounded procfs enumeration;
macOS uses its bounded group enumeration. A live or unverified group
member prevents successful shutdown. Windows retains the existing
Job Object termination and zero-active-process check. These mechanisms
cover their owned containment scope, not arbitrary detached processes.

A failed stop keeps the owned child handle and lease in the native slot
for a stop retry. Automatic cleanup no longer silently clears an
unverified slot; startup cannot return a pairing code for a processor
whose stop was requested. If an owned handle must be dropped without
verified shutdown, the signed-store marker is retained where applicable,
and native launch/package mutation are blocked for that Studio session.
The read-only native capability reports `cleanupRequired`. Restart of
Studio or of the local worker is not itself evidence of recovery;
operator verification is required. Restricted process visibility and
detached Unix descendants remain explicit limitations.

Local external-tool timeouts and failed temporary-directory cleanup
also latch the loopback worker's admission gate. That worker gate is
in-memory, survives error translation within the current attempt, and
has no HTTP reset. The isolated/shared API does not adopt the local
worker latch. No new arbitrary-process killing interface is exposed.


## LCC-08z — Per-attempt filesystem and environment separation

The loopback worker scopes a private temporary workspace to each admitted
document operation or dependency check, inside the cancellation/cleanup
context. Publication stages use owned child directories. Cooperating
subprocesses receive attempt-local temporary and XDG cache paths without
changing process-wide cwd/environment or installed-tool discovery.
Unverified termination or stage cleanup retains the remaining workspace
for operator recovery rather than deleting files that may still be in use.
No automatic sweep or arbitrary cleanup path IPC is introduced.

This is not a process or OS filesystem sandbox. Existing native Job
Object/process-group boundaries and detached Unix descendant limitations
remain. On Unix temporary roots use the private mkdtemp directory mode;
Windows relies on the operating system's temporary-directory ACL.
Physical multi-platform tool compatibility and actual per-job kernel
containment are separate acceptance work.
