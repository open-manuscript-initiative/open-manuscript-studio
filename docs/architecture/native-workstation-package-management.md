# LCC-08i — Native offline signed package management

This increment connects the existing operator-configured signed store to the
desktop PDF processing dialog. It uses the independent Rust verifier and a
native transaction implementation interoperable with the JavaScript operator
tool. There is no dependency download, archive extraction, generic shell,
package hook or executable invocation during management.

## Availability and user workflow

The same compile-time Ed25519 public key and explicit absolute
OMI_WORKSTATION_STORE root are required. No production key or bundle is
introduced. The parent of a new store must already exist and be a private
operator-controlled directory. Store-managed Windows, mobile, browser and
older builds do not enable these operations.

1. With the local processor stopped, select **Verify installed packages**.
   Rust verifies both referenced generations in full; an absent store
   is distinguished from a damaged or locked existing one.
2. A new root can be explicitly initialized after native confirmation.
   An existing store is never reset, even if its state file is missing.
3. Select **Install or update from a folder** and choose the directory
   containing manifest.json, manifest.sig and payload in the operating
   system's folder picker. Confirm the local operation. Only a strictly
   newer approved signed package matching the exact embedded module,
   platform and compiled key can activate.
4. An explicit rollback shows the exact current and previous sequence in
   a native confirmation. Both are reverified and the highest accepted
   sequence is retained. A stale selection or changed counter is rejected.
5. The status shows the verified active and previous generation and
   high-water counter. It does not expose local paths or keys. Start
   and pair remains a separate explicit action, with fresh verification.

The main local WebView can request these fixed commands only. No path,
manifest, executable, trust key or shell instruction enters command IPC.
Cancellation of the OS dialog returns no transaction result. The UI
does not report success until the native command returns; it disables
other processing choices during a package operation. A completed local
transaction or confirmed stop invalidates obsolete local processing
leases without selecting a remote processor.

## Transactions

The same exclusive .transaction.lock guards inspection, installation,
rollback and the lifetime of a running native workstation. Rust stages
in a fresh private sibling directory, hashes exactly the copied bytes,
applies signed Unix executable modes, syncs and independently verifies
the staged manifest and complete file set. Content-addressed slots
are never intentionally overwritten. Valid orphan slots can be reused
after verifying both the selected source and stored slot. A synced
same-directory state-file replacement commits activation; failure before
publication preserves the old selection. The high-water is monotonic
within this store and rollback cannot reset it. Native tests verify JS
store interoperability, real signature checks, stale confirmations,
running-lease exclusion, failed update preservation and replay refusal.

This uses the existing locked tempfile crate in the desktop production
target. Same-user adversarial races, power-loss durability, platform ACL
acceptance, multi-process recovery and process-tree containment remain
separate. No automatic recovery of an abandoned lock or damaged state
is attempted. Full verification can require reading several GiB; the
operation runs off the UI thread, not in the editor render loop.

## Release boundary

Only already approved directory packages can be selected. The
LCC-08c–f candidate artifacts are not distributable packages. Independent
vendor signatures, complete license/SBOM review, production trust key,
actual signed packages, OS policy and physical device acceptance remain
open. No production deployment or release; existing application
release gates and manual workstation mode remain unchanged.

LCC-08j adds [single-file signed package transport](workstation-package-archive.md) as an alternative to directory selection, using the same offline approval and store transaction.
