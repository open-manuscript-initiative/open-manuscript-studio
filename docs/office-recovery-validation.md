# Office import recovery acceptance

Scope: local Studio session persistence (IndexedDB). This is not a guarantee of
native filesystem persistence, server database recovery, or power-loss durability.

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
