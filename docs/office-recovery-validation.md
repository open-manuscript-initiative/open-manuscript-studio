# Office import recovery acceptance

Scope: local Studio session persistence (IndexedDB). This is not a guarantee of
native filesystem persistence, server database recovery, or power-loss durability.

Current desktop existing-file Save and the production storage process-interruption
suite are documented in [native working-file Save](native-working-file-save.md).
The earlier filesystem sections below retain the history of the isolated staging
experiment and the prior direct-write implementation; they are not the current
ordinary desktop Save route.

## Upgrading from Studio 1.0

Before the upgrade, save every open tab to its own **.omi** file, including on
personal devices. Check that each file opens and contains the latest edits and
attachments. Keep a backup of the profile. A session checkpoint alone is not a
portable copy.

After the upgrade, sign in to the intended account and use **Open or import a
document** for each saved file. The same help appears in every empty workspace.
It does not indicate whether anyone used this device before. Studio leaves the
old, unowned recovery store in place and never assigns it to a new login.

If a file is missing, take the following steps.

1. Keep the original device and profile intact. Do not clear site data, remove
   the application or downgrade the live installation. Check your downloads,
   backups and saved documents under your own account first.
2. Close Studio and have the authorized owner or administrator preserve a
   complete profile copy, including the browser or WebView origin's IndexedDB
   session and asset stores. Keep it private. Establish ownership before
   opening any content. Stop if ownership is uncertain on a shared device.
3. On an isolated copy of the owner's pre-upgrade environment, use the matching
   Studio 1.0 build, profile and original origin. If the old session can be
   restored there, save and verify each document separately as above. Never
   rename the unowned database into an account's storage or overwrite the
   current profile. If the copy cannot be opened, retain it for administrator
   assistance. Recovery is not guaranteed.
4. Open the verified files in the current Studio under the owner's account
   and check their contents before retiring any backup.

## Account changes and tab closure

Studio starts recovery after identifying the signed-in user. The API server and
account ID select the tab set, Office import journal, local asset cache and
explicit close marker. Signing out clears the in-memory document and file paths.
A returning user can recover their own work on the same device. Each browser
window with cross-window messaging also locks its workspace on sign-out.
This separates workspaces inside Studio. People sharing an operating-system
profile still share access to its local files and browser storage.

When you choose **Sign out**, Studio waits for the current workspace to be
saved. If that fails, you stay signed in. Retry, cancel to return to the
editor, save a separate copy of the active document, or explicitly leave
without saving. A separate copy covers only the active document. Check the
download and save other open tabs individually before leaving. A forced
account change in another window still locks the old workspace immediately.

Studio records a server-specific lock before contacting the server. If the
browser cannot store it, Studio keeps the workspace open and explains how
to retry. After the lock is set, a timeout or unexpected response leaves
the workspace locked across reloads. **Retry sign-out** before handing over
a shared device. The server may still have an active session until it
acknowledges the request with HTTP 204. The lock contains only a random
identifier. Native Studio keeps the existing session credential for the
retry and removes it on confirmation.

Both the tab close button and **Menu → Document → Close document** offer
Save, Close without saving and Cancel.
An unsuccessful save leaves the document open. In a browser that can only
start a download, check the downloaded .omi file and confirm closure.
Closing the last tab returns to the signed-in empty workspace.

## Automated checks

- `npm run test:draft-models`: validation, generation checks, recovery decisions,
  digest compatibility, write-failure handling and autosave queue ordering.
- `npm run test:office-recovery:e2e`: real Chromium IndexedDB, concurrent writes,
  journal discard/resume, forced process termination and recovery with the same
  profile. No retries. This gate runs before the longer publication regressions.
- `npm run test:e2e`: existing full browser coverage, including the recovery spec.

A successful native build is not native runtime recovery evidence. Keep these
outcomes distinct in release reports.

## Native runtime acceptance (not automated by the current browser suite)

Use an isolated test account/profile and disposable DOCX/ODT fixtures. Record
Studio version, OS/WebView version, platform, case, and observed result. Do not
use production manuscripts or delete an actual user's application data.

Run on Windows/WebView2, Linux/WebKitGTK, macOS/WKWebView, Android and iOS, where
available:

1. Open a prior manuscript and edit it. Export a separate backup. Confirm local
   saving is available before starting the fault test.
2. Start a reviewed DOCX or ODT import. Interrupt after preparation using a
   controlled test boundary; relaunch without wiping the WebView data. If the
   boundary cannot be identified, record the case as not assessed.
3. For an observed prepared journal, check the prior manuscript is retained,
   explicit resume revalidates the candidate, and discard does not replace the
   earlier manuscript.
4. Force-stop a process after an acknowledged local save, not after a graceful
   application exit; restart with the same profile. Check the saved text and
   document identity. Repeat for an already committed import.
5. Where a second application window shares the same storage, check that a
   stale writer does not overwrite the newer session and that unsaved work
   can be exported. If windows use separate stores, report that distinction.
6. Simulate storage failure only in a disposable profile. Check the editor
   remains available, the failure notice is visible, and the notice clears
   after a subsequent successful save. Check the explicit-close behavior.

The native runtime cases remain unverified until executed on each target.
Older WebViews that do not expose the IndexedDB durability option use the
engine's default transaction durability. A strict durability request is not
proof that the OS, disk or filesystem survived a power failure.

## Isolated native Linux WebKitGTK fixture (opt-in)

The fixture has a separate Tauri application identifier and separate frontend
output. It imports the actual Studio storage, validation and startup recovery
services, but does not load the production editor or authenticate to its server.
Do not install or publish this fixture as Studio. Use a disposable Linux desktop
or CI worker with WebKitGTK, WebKitWebDriver and `tauri-driver` installed
(see https://v2.tauri.app/develop/tests/webdriver/). Build from the repository root:

```sh
npm ci
npm run schemas:generate
npm run i18n:po:compile
npm run i18n:returned:generate
CARGO_TARGET_DIR="$PWD/src-tauri/target/native-recovery" npm run tauri -- build --config src-tauri/tauri.recovery-test.conf.json --no-bundle
npm run test:native-recovery
```

Use a graphical session (or `xvfb-run -a npm run test:native-recovery`). The
runner starts its own driver process group and uses fresh XDG directories per
case; it never connects to an existing user application. It terminates that
group, restarts with the same case profile, checks the restored manuscript ID
and journal status, then removes only its disposable profile. Run this only
with the separately built fixture at the specified target path. The three
cases cover prepared-resume, prepared-discard and committed-first-open.
Native execution is not yet verified; Windows, macOS and mobile remain
separate acceptance work. No test IPC or WebDriver server is added to the
production application.

## Large-session performance measurements

```sh
npm run benchmark:session-recovery
npm run benchmark:session-recovery -- 320 2000 10000
```

The benchmark uses synthetic documents and reports five samples for each size,
snapshot bytes, SHA-256 and compare-and-swap decision timing, structured clone
timing and sampled heap/ArrayBuffer deltas. It asserts exact SHA-256 agreement
with Node crypto. These are CPU/serialization measurements, not disk flush,
actual editor latency or peak process-memory measurements; no machine-specific
time threshold is used. No private manuscript content is emitted.

## Native manuscript save integrity and staged replacement

The production native JSON Save, Save As and portable-copy paths serialize
writes and their read-back verification per exact provider path within one
frontend runtime. A write is not reported as successful before valid UTF-8
content matches the serialized manuscript. A failed verification does not
install a new working path; the in-memory manuscript remains available.
A provider that permits writing but denies read-back is explicitly reported as
unverified. This check is not atomicity, cross-process locking, provider
durability, or automatic recovery of a previously truncated file.

The isolated Rust staging experiment in
`src-tauri/src/atomic_manuscript_write.rs` creates a unique sibling with
exclusive creation, flushes data before replacement, avoids destructive
fallbacks, and reports directory-sync support separately from commit success.
It has unit tests for cancellation, successful replacement, new-file commit,
external target changes, failed replacement and Unix symlink/private-stage
handling. The existing desktop build matrix compiles/runs these tests using
`rustc --test` on each runner platform; no new dependency is required.

This experiment is intentionally **not connected to the production Save or
to any Tauri IPC command**. No filesystem permission is widened. Before
production integration, validate exact picker scope, platform ACL/metadata
preservation, shared/remote filesystem behavior, concurrent path replacement,
orphan-stage handling and real native process interruption. The current
production file write can still be interrupted or truncate a target. Mobile
document-provider guarantees must be evaluated separately.

Ordinary native Save additionally compares the SHA-256 of the current file
with the last observed or successfully verified bytes for that manuscript.
The comparison and baseline advance execute within the existing path queue.
A failed read, changed file, or invalidated association refuses the write;
Save As remains the explicit way to choose a new destination. This is
optimistic conflict detection, not a filesystem CAS: a different process can
still change a file between the comparison and the direct write. The digest
and path binding remain runtime-only.

The isolated Rust tests also launch a child test executable, wait until the
prepared or committed storage boundary, then forcibly terminate only that
child. The parent checks prior bytes and the orphan stage before commit, and
new bytes after commit. This is an actual process-termination test for the
staging experiment, not a production Tauri/WebView runtime test or a
power-loss test. New-file publication uses a no-clobber hard link instead of
a replacement rename; filesystems without hard-link support fail closed.
Existing-target replacement, ACLs and orphan-stage recovery remain unresolved.

### Explicit recovery of a remaining staging file

The desktop manuscript Open dialog also offers the Interrupted save filter.
The author can select a known `.omi-stage-<pid>-<sequence>.tmp` file. The
ordinary local OMI validator must accept its contents; arbitrary temporary
names are rejected and a staging name does not prove authenticity or
completeness. Open never installs the stage as a writable working path.
Save uses a new file picker. There is no auto-discovery, auto-replay,
automatic deletion, or recovery of broken JSON. The feature adds no Tauri
filesystem permissions and does not change mobile provider filters.

The staging experiment also rechecks the observed stage before commit and
only attempts cancellation cleanup for a matching observation. A changed
or substituted stage is left untouched. Unix tests additionally check
ordinary permission bits, reject hard-linked or special-mode targets and
refuse owner/group mismatches; the stage starts private. Windows uses a
weaker std metadata comparison. Neither comparison is an OS-enforced
compare-and-swap. ACLs, extended attributes, directory substitution races
and Windows security descriptors are not covered, so production atomic
replacement is still disabled. Tests do not establish native WebView or
power-loss durability.

### Linux: explicit safe new copy (production opt-in)

The installed Linux Studio now offers a Safe new copy action separately from
normal Save, Save As and portable backup. It obtains the destination through
a new native save dialog on each call; the IPC accepts manuscript JSON only,
never a path. Its Linux capability is local-main-only and retains explicit
permissions for the two existing updater commands. It grants no additional
generic filesystem scope and does not change the working file association.

The Rust implementation uses the existing locked libc version, a held
directory descriptor, an anonymous private O_TMPFILE inode, sync and bounded
read-back comparison, then publishes the name using a no-clobber linkat call.
A crash before publication leaves no named partial file; an existing name
(including a symlink) cannot be replaced. If O_TMPFILE, procfs or hard links
are unsupported, the operation fails without a direct-write fallback.
A directory-sync or location uncertainty after successful publication is
reported separately. This does not guarantee hardware power-loss survival or
protection against arbitrary hostile processes with the same OS identity.

Five Linux unit tests exercise the actual filesystem behavior in the
existing desktop CI workflow: anonymous cancellation, content and private
mode, existing-file collision, symlink collision and directory substitution.
The local-main IPC/dialog and actual installed Studio UI must still be
validated on a Linux desktop. Windows, macOS and mobile are unchanged.
Existing-file replacement, full ACL/xattr preservation and normal Save
atomicity remain separate work. HU/EN/DE action strings; English fallback
for other UI locales.

### Windows: explicit safe new copy

The same native picker action is available on Windows. The first implementation
requires a canonical drive directory and NTFS. UNC and device paths are refused;
mapped/network-drive and reparse-provider behavior is not established.
The stage uses exclusive CREATE_NEW access, inherits the selected directory's
ACL, and stays open with no sharing while content is written, flushed and
verified. Publication uses SetFileInformationByHandle/FileRenameInfo with a
held directory handle and ReplaceIfExists false. The action does not accept a
path via IPC. Existing files, including hard-linked destinations, are never
intentionally replaced. Cancellation requests deletion via the owned handle,
not by pathname. A killed process or failed deletion may leave a named stage;
the explicit validated-open flow can inspect a complete one.

Unlike Linux O_TMPFILE, the Windows temporary name can survive a crash. Its
inherited ACL is not a private owner-only guarantee; permissions are those of
the chosen folder. Existing file ACL/security-descriptor preservation is not
implemented because existing-file replacement is intentionally not allowed.
Directory durability is reported as unconfirmed on Windows even after
publication; no hardware power-loss guarantee. Five Windows filesystem tests
join the existing desktop CI gate. Actual Windows UI/picker and process-kill
acceptance remain unverified. macOS and mobile are unchanged.

### macOS: explicit safe new copy

The shared desktop action is now also implemented for macOS. It restricts
the destination to a local APFS or HFS+ volume. It creates a private sibling
staging directory (0700) and exclusive staging file (0600), relative to held
directory descriptors. Owner/mode and Darwin extended ACL checks reject
inherited ACLs or uncertain permissions before manuscript bytes are written.
After file sync and bounded exact read-back, renameatx_np(RENAME_EXCL)
publishes the new name without replacing an existing entry. Both affected
directories are synced where supported; unsuccessful sync is reported as
uncertain durability, not rollback. No caller-supplied path, no new generic
filesystem scope, no direct-write fallback, no existing-file replacement.
A process kill can leave a hidden staging directory and possibly incomplete
temporary file; a complete stage may be explicitly selected and validated
through the existing desktop Open filter. Cleanup is non-recursive and only
uses observed object identities. Remote and unsupported filesystems are
rejected; File Provider behavior, extended ACL preservation on existing
files, hostile same-user writers and power loss are not certified.

Five macOS filesystem tests cover cancellation, private verified content,
file and symlink collisions, and parent substitution. The existing macOS
desktop runner jobs execute these tests for the runner's host architecture;
cross-built bundles alone are not runtime evidence. Actual installed
application/picker and process-kill tests remain pending. Mobile unchanged.

### Android/iOS: verified new provider copy (not atomic)

A separate mobile action prepares valid portable JSON and checks its UTF-8
size against the import limit before opening the OS save picker. A fresh
random default name avoids reusing iOS placeholder names. Android uses
ACTION_CREATE_DOCUMENT through Tauri and content://; iOS uses the Files
picker and file://. The selected path must not be a known working path and
must read as empty before any write, within the same-path queue. Unreadable
or nonempty targets fail closed. After writing, exact content read-back is
mandatory. The original working association is unchanged on success,
failure and cancellation. iPadOS desktop-style user agents with multitouch
are classified as mobile, not macOS.

This is a provider-mediated verified copy, not atomic publication: the
picker may itself create/export an empty placeholder (or offer replacement
confirmation), and the provider may change data after the preflight or
fail midway. Exact URI comparisons cannot detect all aliases. Read-back
is not evidence of remote upload, cloud sync or power-loss durability.
No automatic deletion, new generic scope, app-private persistent copy,
or native provider atomicity claim. The user must select a new name, not
confirm replacement of an existing document. Real Android SAF and iOS
File Provider tests with local and cloud targets are still required.
Mocked provider regressions cover bound/nonempty/unreadable targets,
cancellation, unique names, iPadOS detection, verified copies and same-path
queue collisions. English/Hungarian/German action text, English fallback.

### Acknowledged recovery checkpoint before ordinary native Save

The own-device document menu's ordinary Save to an existing working path
now supplies a pre-overwrite callback. Within the existing exact-path
queue it waits for an explicit flush of the current immutable manuscript
to the existing last-session IndexedDB store. The flush shares the session
queue, generation checks, transaction-completion boundary and existing
strict-durability request. An unresolved Office journal, unavailable
storage, storage conflict, closed workspace or superseded manuscript fails
closed. The normal external-file digest check follows the checkpoint.
The prior working-file path is not changed by rejection.

This is protection of the in-memory manuscript through existing session
recovery, not an atomic replacement or a retained backup of the previous
external file. The usual close/clear policy still applies; no new storage
record or path is retained. Explicit Save As, separate copy and export
remain available if local recovery storage fails, including on shared
devices. The check is wired through the own-device document menu; the
low-level native save helper accepts an optional callback for that caller.
A later session change or power failure may still affect recovery.

Two native-service regressions check that a rejected or pending checkpoint
prevents an external write and that changes during the checkpoint are
detected. Two real IndexedDB browser regressions check acknowledged current
content, rejection of a superseded manuscript and preservation of a
pending Office journal. Native WebView execution is still required.

### Native save memory reduction

The read-back comparison now uses a fatal streaming UTF-8 decoder in 64 KiB
chunks against the existing serialized string; BOM, malformed bytes, content
and length mismatches still fail. SHA-256 passes a view over an existing
ordinary ArrayBuffer to WebCrypto rather than allocating another full JS copy.
Shared/cross-realm backing buffers still use a safe copy. All native JSON
save actions preflight the same UTF-8 import size ceiling without a full
Blob/encoding allocation; Save As checks before opening the picker.
The underlying Tauri readFile, JSON serializer, IPC and WebCrypto internal
snapshot still require document-sized allocations. This is not streaming
filesystem I/O or a measured peak-memory guarantee.

Run `npm run benchmark:native-save` (optional MiB sizes, 1–128) to compare
full versus bounded decoding and measure SHA-256 with synthetic content.
Results report sampled heap/ArrayBuffer deltas and elapsed CPU-side time,
not peak process memory, editor latency or filesystem throughput. Added
regressions for UTF-8 boundaries, malformed sequences, BOM, length limits,
subarray digests and shared buffers. Updated the document-menu placement
test to require the newly introduced recovery callback rather than its old
single-argument call signature. No checks disabled.

### Native process-boundary regression coverage

The desktop cargo test gate now executes the shared atomic-new-copy process
tests in addition to the platform filesystem tests. A child of the actual
test executable invokes the production PreparedCopy backend in an isolated
synthetic directory. The parent waits for acknowledgement, kills only the
owned child, then inspects destination bytes and remaining staging objects.
Three boundaries are covered: prepared but unpublished, published, and
destination collision after preparation. Linux must leave no named stage;
Windows/macOS must retain the verified stage at the prepared boundary.
The collision must preserve the other writer's bytes. This tests actual
process termination on the CI runner's filesystem, not the native picker,
full production UI, mid-syscall termination or hardware power loss.

The opt-in Linux/WebKitGTK isolated fixture now also tests the actual
flushNativeSaveRecoveryCheckpoint boundary: load and edit a synthetic
manuscript, await the IndexedDB transaction, kill the owned process group,
then restart with the same isolated profile and verify the restored ID and
title. No external working-file write is simulated or claimed in this case.
The runner remains opt-in (see earlier commands); full native fixture
execution and physical-device tests are separate from cargo test evidence.

### Windows CI correction: FileRenameInfo destination

The Windows run 46799511368 compiled successfully but the successful-publication and process-boundary tests failed with Win32 error 87. Switch the rename request from a relative name and non-null RootDirectory to the documented absolute UTF-16 destination with RootDirectory NULL (Microsoft FILE_RENAME_INFO). Keep the source handle, no-replace semantics, directory pin and identity check. The destination path is resolved by Win32, not relative to the directory handle; this is not protection against arbitrary ancestor namespace substitution. Collision tests now reject error 87 as false evidence of collision protection; add a Unicode directory/name test. No fallback to overwrite or direct write. The new Windows runtime result is pending.

### Account-scoped recovery upgrade (2026-12-30)

Before upgrading from a build predating account-scoped recovery, save every open
manuscript as an ordinary portable `.omi` file, verify that it reopens with its
assets, and retain the original files. The new build retains the old unowned
recovery/asset stores but does not automatically attach them to a signed-in
account. On a shared device there is no trustworthy account ID in that cache.
Do not clear browser/WebView site data if an unsaved document is missing. Preserve
the original profile and any backups; obtain operator-assisted offline recovery
from an isolated copy only after ownership has been established independently.
Never transplant the entire old database into a newly signed-in account or expose
ambiguous cached manuscripts. A recovered portable file can be opened normally
by its authorized owner. Existing `.omi` files remain supported. The legacy
cache is not a verified backup and an unsaved or truncated record may not be
recoverable. Current account-scoped sessions retain their normal recovery path.

## 2026-12-31 — Retained attachments and conflict-safe repair

The full OMI container preserves all declared attachments, including those not
referenced by the current text. Save/reopen verifies their raw-byte SHA-256 and
size. An IndexedDB write is durable only after transaction completion; memory-only
bytes may still be exported. A read failure is not absence. Restore only from a
verified package with the same manuscript ID, matching asset ID, media type,
size and SHA-256. The recovery operation compares the bytes it observed with
the stored bytes and writes in the same read/write transaction. A concurrent
change is skipped rather than overwritten; inspect again before retrying. This
does not replace text, metadata or revision history. The account generation
boundary remains in force. Unknown or invalid research workspace records are
retained for explicit recovery, not replaced with default state.
