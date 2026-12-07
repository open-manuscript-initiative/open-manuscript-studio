# Existing native working-file Save

The installed desktop Save and Save As routes call the production Rust
`save_manuscript_atomically` command. The command accepts only an absolute target
already allowed by the native dialog's filesystem scope, from the local main
WebView. Sibling staging does not grant JavaScript access to the parent folder.
Old shells without the command fail closed, with no direct-write fallback.

Ordinary working-file Save still flushes the exact current manuscript to the
existing IndexedDB recovery checkpoint before entering native I/O. It retains
per-path serialization, working-association checks and frontend read-back.
The Rust transaction additionally checks the expected SHA-256 against the opened
file, writes an exclusively created sibling, flushes and verifies its bytes,
rechecks target/stage identities and observations, and replaces the target only
after successful preparation. POSIX uses directory-relative `renameat`; Windows
uses `ReplaceFileW` without flags that ignore metadata/ACL errors. New destinations
use a no-replace publication operation. There is no truncate/delete fallback.

Unix replacement preserves owner/group, mode, extended attributes and ACLs
(Linux POSIX ACL xattrs; macOS descriptor-based ACL copying). Windows protects
the empty stage using the original security descriptor and retains destination
metadata through `ReplaceFileW`. Unsupported metadata preservation, symlinks,
nonregular or hard-linked targets and unexpected external changes fail before
replacement. An uncertain post-publication result remains an error; it never
claims the earlier file was rolled back. Directory synchronization is reported
separately, and is not claimed for Win32.

After an interrupted pre-publication write, the old target remains complete.
A partial or verified `.omi-stage-<pid>-<sequence>.tmp` can remain. Existing
explicit stage opening validates it and opens a separate copy, never an ordinary
overwrite association. No startup code automatically replays or deletes stages.
The existing session checkpoint remains the recovery path for unsaved editor work.

Android/iOS document providers have no shared atomic-replacement primitive.
Ordinary mobile Save chooses a uniquely named new provider document. It checks
that the selected URI is empty and unbound before writing, verifies the bytes,
and installs the new working association only after success. Populated or bound
URIs are rejected. Cancellation/failure retains the original association. Real
provider picker/cloud behavior remains separate physical-device acceptance work.

## Executable evidence

`npm run test:native-safe-save` compiles the **same storage source used by the
production command**, without Tauri/WebView dependencies or a mocked filesystem.
It runs on Linux, Windows and macOS in the desktop workflow. The parent starts
an isolated child writer and forcibly kills only that owned process at:

| Observed boundary | Target after forced termination |
| --- | --- |
| Half of the stage written | Exact complete prior OMI bytes |
| Stage flushed and read-back verified | Exact complete prior OMI bytes |
| Replacement completed, before directory sync/read-back | Exact complete new OMI bytes |
| Final read-back completed | Exact complete new OMI bytes |

A fresh process reopens the target after every kill and checks the title, notes
and image sentinel. Byte-exact equality binds the result to the synthetic OMI
fixtures, which also reopen through the production TypeScript OMI parser with
revision history, note anchors and image data. Additional child tests change the
target or stage during preparation and verify refusal without target damage.
Windows tests check security-descriptor and creation-time preservation. Unix
checks modes/xattrs, ACLs and symlink/hard-link rejection. Linux CI requires a real
POSIX ACL fixture; the local scratch filesystem lacks POSIX ACL support, which
is explicitly reported rather than counted as local ACL evidence.

Frontend regressions exercise the actual service adapters, digest/IPC arguments,
read-back failure, unsupported native commands, absence of destructive fallback,
checkpoint rejection/ordering, Save As and verified mobile copies.

The Unix suite also verifies a read-only manuscript. Linux CI stages a 3 MiB valid JSON document on a dedicated 2 MiB filesystem. It requires the operating system to return ENOSPC, checks the last confirmed bytes, and saves a smaller revision after verifying cleanup of the partial stage.

This is filesystem/process-interruption evidence at controlled production I/O
boundaries. It is separate from the existing WebView/IndexedDB checkpoint tests.
It does not certify power loss, every possible filesystem/provider implementation
or an OS-level compare-and-swap against noncooperating external writers.
