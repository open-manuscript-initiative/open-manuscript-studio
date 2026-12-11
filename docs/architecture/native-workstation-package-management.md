# LCC-08i — In-app offline signed package management

This increment adds first install, update and one-generation rollback from
the native desktop processing settings. It consumes an already unpacked
**approved signed package directory** (LCC-08g format), not an unsigned CI
candidate, ZIP download or vendor installer. The app does not fetch packages
or execute installation scripts. No production trust key or approved binary
is added.

## User flow and trust boundary

A build with the separately provisioned compile-time Ed25519 public key and
an eligible desktop distribution exposes the local package manager. Choose
Install or update. The native OS folder picker supplies the source path;
the WebView supplies only its locale. Rust authenticates the manifest,
checks target and exact embedded workstation module, then asks for native
confirmation of the signed generation and byte count. After confirmation,
the exact manifest identity is checked again. Every file is verified while
copying to a private staging tree and the completed copy is independently
rechecked. No payload execution is needed to install.

The managed store is in the app-local data directory, under
workstation-packages/<embedded-module-sha256>. A successful first install
publishes the whole store only after verification, so a failed first install
does not select an empty store. Subsequent updates retain the previous
generation and atomically replace the selection state. A selected generation
is not automatically launched. Start and pair explicitly. Package changes
clear prior processing consent and invalidate old session leases.

An explicitly configured OMI_WORKSTATION_STORE still takes precedence.
It is managed by the operator outside Studio. Otherwise the presence of the
managed store selects signed-store mode; if its verification fails, the
native adapter does not fall back to a manually configured runtime. If no
store is selected, the existing explicit manual runtime remains available.
A missing build key, mobile/browser context, or Microsoft Store-managed
distribution disables this in-app executable distribution path.

## Transactions and recovery

Rust and the offline JS tool share the same state schema, Ed25519 key
fingerprint, release counter, content-addressed slots and exclusive lock.
Native install requires a stopped owned processor, blocks concurrent
native start/mutation, and acquires the store lease across copying and
state publication. A separate parent lease coordinates first install.
No generic filesystem or shell IPC is added. Rollback confirms the exact
current and previous signed generation identities, re-verifies both, and
keeps the high-water release counter. A failed operation does not replace
the selected state; verified orphan slots can be reused. Old slots are
retained, not automatically deleted. A lost or corrupt existing state
must never be treated as an empty store.

The UI exposes a selected (not necessarily reverified) generation, previous
generation, running state and locked/invalid status. It never discloses
private filesystem paths or arbitrary subprocess diagnostics. The current
scope assumes a private operator/user-controlled store, stable while
in use. Same-user adversarial filesystem races, physical power-loss
durability, forced-exit process-tree cleanup, Windows/macOS ACL and
platform/Store acceptance remain separate. Only same-volume replacement is
asserted. The previous manual recovery rule applies to abandoned locks;
do not clear one while an owned or external processor may still be running.

The native tests use the actual JS-signed fixture and JS inspection of
Rust-created state; they exercise first-install failure, changed-confirmation
rejection, launch lease, update, rollback, anti-replay and missing-state
refusal. Existing signature/payload/launch tests remain enabled. Production
distribution still requires reviewed complete signed packages, license
decisions, independently provisioned key, platform containment and physical
acceptance. No release or production deployment is authorized here.
