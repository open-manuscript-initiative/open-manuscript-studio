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
