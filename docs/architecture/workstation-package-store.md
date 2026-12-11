# LCC-08g — Signed workstation package store (transaction core)

This is the offline, operator-only installation and update core for a future
native dependency distribution. It does not expose a WebView command, fetch
from a package server, run installers or execute package contents. It does
not sign a release, approve licensing, or change Studio's native launch path.
All tests generate ephemeral test-only keys and synthetic nonexecutable
payloads. No production trust key or approved package is committed.

## Trust boundary

A separately approved package is a directory containing exactly:

- `manifest.json`: the exact signed UTF-8 bytes, format
  `omi-workstation-runtime-package/1`, approval
  `approved-for-distribution`, sourceSha (40 lowercase hex), target
  (linux-x64, windows-x64, macos-x64, macos-arm64), releaseSequence
  (positive safe integer), moduleSha256, and files.
- `manifest.sig`: detached raw 64-byte Ed25519 signature of the manifest.
- `payload/`: the complete signed file tree, including node (node.exe on
  Windows), workstation.mjs, LICENSES.txt and sbom.cdx.json. Each files entry
  has path (relative portable path), bytes (integer), sha256 (64 lowercase
  hex), executable (boolean). The runtime is marked executable; the module
  and license/SBOM files are not. No links, duplicate paths, case collisions,
  unlisted files or empty unlisted directories are admitted. Materialize
  legitimate linked dependencies separately during the approved build.

The Ed25519 verification key and the exact trusted application's
workstation.mjs must come independently from the local trusted distribution,
outside both the candidate and the store. A candidate may not choose its
own trust key. The signed approval field is an assertion by the authorized
release signer, not an automated legal review. The previous unsigned
review-evidence manifest format is intentionally not accepted.

## Explicit offline commands

With Studio and its local processor stopped, use an already trusted
operator Node runtime (24), the script from a trusted source, an independent
public key and the module from the exact trusted Studio build:

```sh
node scripts/workstation-package-store.mjs init ./store /trusted/release.pub.pem /trusted/workstation.mjs
node scripts/workstation-package-store.mjs install ./store /trusted/release.pub.pem /trusted/workstation.mjs ./approved-package
node scripts/workstation-package-store.mjs inspect ./store /trusted/release.pub.pem /trusted/workstation.mjs
node scripts/workstation-package-store.mjs rollback ./store /trusted/release.pub.pem /trusted/workstation.mjs
```

These are operator examples, not current Studio end-user installation
instructions. A store is bound to the exact module digest, target and public
key fingerprint at explicit initialization. Use a separate store for an
incompatible Studio build. The current native bridge is unchanged; inspect
reports the verified active payload but does not start it.

## Transaction model

An exclusive transaction lock prevents concurrent cooperating operations.
Stage copies only manifest-listed regular files in a private fresh directory,
checks hashes while copying, applies signed executable modes on Unix, syncs
files and re-verifies the complete staged package. Only then move it to a
content-addressed slot (SHA-256 of exact signed manifest bytes). A single
same-directory state-file replacement commits the new active generation and
retains the previous generation. Previously reviewed slots are not deleted
or overwritten. A valid orphan slot may be reused after full verification.
A failed transaction before state publication leaves the old pointer intact.

An explicit rollback re-verifies both installed generations and selects the
previous one. The local high-water sequence never decreases; ordinary install
rejects an equal or older sequence even after rollback. A missing or malformed
state, altered payload or changed key/build fails closed rather than resetting
the counter. This is local anti-replay, not hardware-backed anti-rollback.
It assumes a private operator-controlled store and no hostile same-user
filesystem mutation. Do not edit the store or run install during processing.

If the process crashes, inspect the lock, state and slots with Studio stopped
before manually removing an abandoned lock. There is no automatic stale-lock
expiry, automatic garbage collection, cross-build rollback or network
recovery. LCC-08m adds bounded native transaction-debris cleanup as described below.
Same-volume rename provides the state transition; actual power-loss
durability, Windows junction/reparse behavior on physical systems, ACLs,
process-tree containment and installer/update integration still need acceptance.

## Remaining release gates

The next native integration must independently verify a production-pinned
key and exact module compatibility, reverify installed payloads before
launch, coordinate quiescence across Studio processes and expose clear
activation/rollback state. Do not substitute this operator script for that
boundary. Complete the distribution SBOM, per-platform licenses, independent
vendor signatures, exact signed packages, OS/Store restrictions and physical
acceptance. The currently staged LCC-08d–f test candidates remain unsigned,
not approved distributable packages.

LCC-08h adds [native signed-store launch verification](native-workstation-signed-launch.md) with a compile-time key and cooperative lifetime lock. Installation and rollback still use the offline operator commands with Studio stopped.

The [LCC-08i native transaction interface](native-workstation-package-management.md) is interoperable with the offline tool. Do not run competing transactions while Studio owns the store lease.

See [LCC-08j single-file transport](workstation-package-archive.md) for packing already approved signed directory packages and direct native file installation.


## LCC-08m — Interrupted existing-store transactions

Before a confirmed native install/update or rollback on an existing store,
Studio acquires the same cooperative lease as the offline operator tool and
verifies the state binding and both referenced generations. Only then does it
remove reserved incomplete staging directories (`.stage-` plus six ASCII
alphanumeric characters) in `packages/` and temporary state files (native
six-character suffix or offline JS UUID plus `.tmp`) in the store root.
Ordinary directory/file types must match; top-level links, reparse points,
unknown names, all content-addressed slots and sibling paths are untouched.
Inspection remains non-mutating apart from its temporary lease. Cleanup
failure blocks the transaction without rewriting the active state.

The active selection and high-water counter are never reconstructed from
staging data. An abandoned lock still requires a trusted operator to verify
that every Studio and processor instance has stopped before removing it.
Do not remove a lock merely because it is old. Then inspect the signed store
and use the usual explicit confirmed action. Missing or corrupt state still
fails closed. No automatic rollback, launch or remote compute fallback.

The regression tests simulate incomplete staging files, live locks, corrupt
state, preservation of unknown/orphan slots and sibling directories, rollback
without counter reset, and (Unix) link safety. They do not simulate actual
power loss. First-install sibling stages and download directories have a
different ownership/concurrency boundary and are not automatically cleaned
by this increment. Physical filesystem/ACL and process containment acceptance
remain required.


## LCC-08n — Scoped first-install and download staging

New first-install and explicit empty-initialization stages are named
`.omi-initial-<SHA256 of store filename>-<random six characters>` inside the
canonical store parent. Under the existing exclusive parent transaction
lease, a confirmed new-store operation removes only matching ordinary
staging directories before creating its own stage. The destination must
still be absent; no incomplete store becomes active. A stale parent lease
continues to require deliberate operator recovery.

New native HTTPS transfers use a separate sibling namespace
`.omi-download-<SHA256 of store filename>-`. The stable `lock` file at that
prefix is locked exclusively using Rust's OS file lock, held until after the
private temporary directory is dropped (including the verified installation
phase). The file is never unlinked by Studio. On the next explicit download,
after obtaining that lock, only matching temporary directories are cleaned.
The OS releases the lock on process death; a surviving processor is still
protected by the independent persistent store lease. Downloads are not
resumed across processes; the signed whole-archive verification and fresh
confirmation remain mandatory. No download is automatically triggered.

The namespaces are reserved within the private cooperative store parent.
Other exact store names, unknown names, top-level links/reparse points,
wrong entry types and legacy unscoped stages are not removed. Do not edit,
replace or unlink the stable lock file, and do not use a parent shared with
untrusted writers. OS locking semantics on physical Windows/macOS/Linux
and supported local filesystems still require release acceptance; no network
filesystem or power-loss guarantee is implied. Old unscoped debris remains
an operator task with all Studio instances and processors stopped.


## LCC-08q — Cross-platform store diagnostics and recovery guidance

The existing native capability command now distinguishes a possibly owned
store lock, an initial-install parent lock, invalid/inaccessible store
metadata and an empty or selected store. Metadata selection remains a
lightweight snapshot, not verification of the signed payload. Explicit
verification of both referenced generations reports a separate integrity
failure. A marker is never treated as proof that its owner is dead.

Only fixed diagnostic categories cross IPC; no local path, signature,
private data or arbitrary error text is displayed. The package dialog
explains the next safe recovery step in English, Hungarian or German
(with English fallback). Failed explicit inspection discards its previous
verified status and blocks native signed-package launch and package mutation
in that dialog until a new successful inspection. An absent destination with
a parent transaction marker is not reported as an installable empty store.
Native launch and transactions still perform independent checks; UI snapshots
are not locks or authorization. No automatic lock removal, state reset,
rollback, package repair or server fallback is added.

Regression fixtures cover live parent and store locks, corrupt state, payload
corruption despite valid metadata, preserved counter and fixed-code mapping.
Actual crash and physical filesystem acceptance remain release gates. An
administrator must establish quiescence and inspect trusted backups before
any manual recovery; never restore an older state merely to clear the error.
