# ADR-036 — Project-owned research data and direct cloud storage

Status: accepted target, 2026-11-14; contract reconciliation proposed 2026-11-15, pending companion merges/CI.

Companion: [OMI #207](https://github.com/open-manuscript-initiative/omi/pull/207).

## Context

Research modules currently keep domain records in browser storage. The family-tree
and relationship-network modules share an IndexedDB workspace scoped by Studio
user and workspace. Studio's direct cloud connections currently proxy object
reads and writes through its API server. This couples the research dataset to a
particular browser/Studio account and makes the Studio server carry both storage
and payload traffic as the number and size of projects grow.

Research projects must remain usable independently of a particular Studio
deployment. A project's research data therefore needs its own portable format
and persistence authority.

## Decision

1. **The project owns module data.** Module datasets are versioned,
   provider-neutral project resources. They are addressed by stable project and
   module identifiers, not by a Studio user ID or the current default workspace.
2. **The selected project cloud location is authoritative.** A user's chosen
   provider stores the portable project resource/package as opaque bytes. The
   provider does not interpret OMI research semantics. Provider credentials and
   device-specific paths are not embedded in the portable project.
3. **Bulk data travels directly between client and provider.** The Studio API
   may perform control-plane work such as account authorization, capability
   checks, and short-lived transfer negotiation. It must not persist or proxy
   research-project payloads. If a provider cannot support a direct client or
   OS-managed file path, the client must disclose that limitation; it must not
   silently fall back to relaying the dataset through Studio.
4. **Local browser storage is a cache.** It can support responsiveness and
   offline recovery, but it is not the only durable copy. The UI must distinguish
   local changes from provider-confirmed saves and must not report a cloud save
   before the provider confirms the write and integrity metadata.
5. **Concurrent edits fail visibly.** Writes bind to the last observed provider
   revision/ETag and content digest. A stale revision produces a conflict state;
   silent last-write-wins replacement is prohibited. Merge behavior is a
   separately versioned project operation.
6. **Publication is an explicit projection.** A project owner selects records
   and fields for a searchable web view. Studio produces a portable static
   publication bundle for a user-controlled host. The source project and cloud
   object remain private unless the owner separately publishes them. Private
   notes, raw imports, participant data, and unselected fields are excluded by
   default.
7. **The first migration target is genealogy.** Family-tree and
   relationship-network views continue to share one dataset, but that dataset
   moves from the user/workspace IndexedDB key to the project resource model.
   Existing local data is preserved until the user explicitly imports or
   verifies its migration; migration must not silently discard it.

## Consequences

- Project data remains readable and transferable without the original Studio
  server or account.
- Studio server storage and payload bandwidth do not grow with research data.
- Cloud-provider authentication and transfer capability differ. Direct OAuth,
  provider-issued transfer URLs, and OS-synchronized files are transport
  adapters to the same project-resource contract, not separate data formats.
- Browser and native clients must expose clear connection, offline, conflict,
  integrity, and save-status states.
- Static publication can be searched in the visitor's browser and hosted by the
  project owner. Live multi-user editing is outside this decision.

## Implementation sequence

1. Define the portable project-resource envelope and validation/migration rules.
2. Add provider-neutral direct-transfer and native-file adapters with
   revision/digest checks; do not route payload bytes through the Studio API.
3. Migrate genealogy/network data as the first project-scoped module resource.
4. Add a reviewed allow-list projection and static searchable web bundle.
5. Migrate other modules incrementally after their existing import/export and
   privacy boundaries are characterized.

This ADR records the accepted architecture. It does not claim these
implementation steps or provider compatibility checks are complete.

## Current implementation slice — reconciliation 2026-11-15

Canonical exchange is OMI-SPEC-360 Draft 0.1.0: `format: omi-research-project`,
string version `0.1.0`, stable project ID, title, created/updated timestamps and
resource descriptors (`resourceId`, `resourceType`, `schemaVersion`, `mediaType`,
`inline` or manifest-bound `path`). The canonical schema and shared golden are
owned by OMI and pinned by immutable commit/checksum in Studio's conformance gate.
Studio generates native-CSP-safe validation at build time; this is not a Stable
format/conformance promotion.

The genealogy adapter edits exactly one supported inline graph, preserving
unknown envelope/descriptor properties and other opaque inline resources. It
refuses unresolved external path members, unsupported versions and ambiguous
supported resources before replacing any state. The single-JSON subset is bounded
by 64 MiB UTF-8, 1,000 resources, depth 64 and 1,000,000 JSON values plus graph
quotas. Archive resolution and provider-integrity evidence remain future work.

**Open as project** retains source identity/resources and is confirmed before
switching away from populated state. **Add to this project** copies only graph
records under the destination identity; it never adopts source project metadata
or silently imports unrelated resources. Dataset replacement for GEDCOM retains
the destination project identity. Opening, editing and switching via undo preserve
project metadata. This explicit distinction replaces treating every JSON open as
an ordinary graph merge.

The account/workspace key is a selection binding, not portable ownership. Durable
local cache records use project-ID-scoped keys within that access scope. Persist
the whole package successfully before updating the selected-project binding;
serialize writes, retain edits on failure and report only local save status.
Previous project caches remain separate; the original legacy key is never
rewritten by loading or the first confirmed migration. Undo is bounded to 30
in-session changes; an exported file remains the portable cross-device backup.
Caches do not grant another account access to project data.

The released `org.omi.research-project` / numeric `1` prototype and bare graph
JSON remain explicit migration inputs. Only canonical output is written. Preserve
the exact prototype source in the namespaced research-project-migration extension;
retain the original file and legacy browser record. Unknown opaque canonical
resources survive current graph edits and save/reopen. Failed/oversized conversions
leave the active project unchanged. No bulk background rewrite is performed.

The genealogy module connects a selected OS-managed file or cloud-synchronized
folder and keeps a permissioned file handle while the module is open. It writes
debounced local edits, polls for changes on a three-second interval and reads
back writes for content verification. Conflicts pause automatic writes and offer
an explicit local/cloud choice. Payloads move between client and selected file;
they do not pass through the Studio API. This adapter does not use Settings'
OAuth cloud-backup accounts. OS/browser file APIs expose no atomic provider
revision check, leaving a narrow race for truly simultaneous writes; avoid
editing the same project on multiple devices at once. Provider-specific direct
OAuth adapters with compare-and-swap and provider-confirmed receipts remain
future work. A local cache write alone never claims provider confirmation.
At this November checkpoint, reviewed searchable public projections were not implemented. See the 22 December refinement below.

## Alternatives, acceptance and revisit

Keeping the prototype as a second canonical format would perpetuate incompatible
consumers. Rewriting every legacy cache on load risks recovery loss. Using a global
workspace as project authority or flattening unknown resources risks wrong-project
writes/data loss. Broad server relay or a claim of cloud completion is rejected.

Require canonical producer/consumer golden checks, prototype/bare-graph migration,
source/unknown-resource preservation, createdAt and identity retention, open/add/
undo/reload distinctions, failure injection for cache/binding writes, native-CSP
and desktop/mobile browser interaction. Existing exact-candidate gates remain;
provider/native/operator acceptance is separate. No manuscript/container-generation
change or database migration is introduced. Revisit for archive resources, resource
schema changes, real provider bindings, concurrent writes or public projection.

## Mechanics compatibility and operation binding — 2026-12-21

The SPEC-360 Draft 0.3.0 envelope remains `0.1.0`. The experimental
`org.omi.mechanics` inline JSON resource uses schema version `1` for the
original beam, truss and force-system cases (case version 1) and schema version
`2` for a workspace that can also contain the five strength models
`profile`, `plane`, `shaft`, `thermal`, `plastic` (case version 2).
Classic-only projects continue to write v1. Adding a v2 case upgrades the
resource explicitly; removal does not silently downgrade it. A known formerly
mislabeled v1 strength workspace is migrated without discarding case data,
descriptor extensions, other resources or identity. Keep its original local
bytes before replacing the cache. Refuse unknown versions, provide raw recovery
export, and keep single-case import distinct from whole-project selection.

For REQ-PRJ-025–027 capture the project and resource IDs, resource type,
media type and schema version before a payload edit. Check the same binding on
execution, including delayed case imports. An ordinary edit preserves the
descriptor and all other resources; an upgrade is a separate operation. A new
selection is presented only after its validated package is locally stored.
Module editing and manuscript contribution remain separate; no new author
editing restrictions. SPEC-350 Draft 0.3.0 evidence must be scoped by module,
version, operation, placement and build; local recovery is not a cloud receipt.
This adapter still accepts exactly one mechanics resource and inline JSON only.
External provider conflicts, path members and independently verified durability
remain separate capabilities.

## Linked graph review and public projection — 2026-12-22

Status: source implementation merged in Studio #1591–1599 and #1601 and
OMI #405, #407–418, #421–422; the additional linked-file validation and
publication-profile identifier guard in this reconciliation require CI.
These are bounded experimental operations under SPEC-360 Draft 0.3.0
and do not change the accepted project ownership target.

**Concurrent graph operations (ADR-005/006/008/013/036).**
[Graph review](https://github.com/open-manuscript-initiative/open-manuscript-studio/commit/32a30d18417408a3cac2c57ccf9b9ddb329cbd90)
requires the last verified common ancestor and the two current candidates.
It combines independent changes, requests decisions on disputed records,
fields and supported list items, validates graph integrity and stages a
single undoable project edit only after explicit Apply and sync.
Recheck the file's actual byte revision before writing; if either copy
changes, keep the candidates and require new review. When ancestry,
identity, unrelated resources, or the supported merge subset differ,
offer only explicit whole-copy resolution. The selected file remains
authoritative for its location. The OS/browser adapter has no atomic
provider compare-and-swap; it cannot guarantee a truly concurrent write
or remote durability. Linked reads and proposed writes must be canonical,
unambiguous inline project JSON; reject duplicate members, non-finite
numbers and unsafe integers before writing. Legacy inputs remain explicit
imports into a new canonical copy, and an invalid linked file can be
disconnected without rewriting it or dropping local edits. Parsed JSON
semantics are supported; arbitrary original numeric lexemes and formatting
are not a lossless byte round trip.

**Review state (ADR-005/008/013/017/036).**
[Checkpoint 0.1.0](https://github.com/open-manuscript-initiative/open-manuscript-studio/commit/184e2fabcd19e827056f54133e0b6e4225ae5de5)
is a private auxiliary artifact, not a project resource, manuscript
extension, authentication or merge authorization. Its
[OMI schema](https://github.com/open-manuscript-initiative/omi/blob/6755afe3e3d05e7460464925f5f95f7222405a6c/static/schemas/graph-review-checkpoint-0.1.schema.json)
is pinned with digest verification. Base/device/linked snapshot fingerprints
and source-line mode bind choices and undo/redo history (at most 4,096
conflicts, 1,024 retained actions, 512 KiB). Import validates the complete
checkpoint before replacing local review state. Review of earlier answers
requires unchanged questions and explicit selection; the same file does not
identify a reviewer. [Autosave](https://github.com/open-manuscript-initiative/open-manuscript-studio/commit/7e19e75b50d5bcc076a148707b4409e2f16fd052)
is a separate IndexedDB device cache scoped to account/workspace, panel,
comparison and mode, with revision-checked transactions, seven-day expiry
(cleanup on eligible review), explicit resume/delete and no automatic replay.
It can be evicted and is not durable authority. An optional exported remote
copy is a full private project and must remain separate from the checkpoint
and be retained only intentionally. No implicit manuscript mutation.

**Write evidence (ADR-006/013/019/036).**
[Linked readback](https://github.com/open-manuscript-initiative/open-manuscript-studio/commit/f87112317400b19bef849db7e5939ff01214552f)
compares all persisted bytes before advancing the verified base. The
private `urn:omi:profile:linked-project-readback:0.1.0` receipt binds
`placement: selected-file`, byte size and SHA-256; it carries no path or
payload. A read-only open, imported receipt or local cache save does not
create a receipt. A prior receipt can be checked against a selected file
and independently retained copy without restoring either. A mismatch
can be a legitimate newer revision. This proves neither provider upload
completion, authorship, freshness, nor permission.

**Reviewed public projection (ADR-008/009/017/019/021/022/036).**
[Studio #1601](https://github.com/open-manuscript-initiative/open-manuscript-studio/commit/1729138333566a06146d439180ebd09cf0796353)
implements the experimental OMI [metadata](https://github.com/open-manuscript-initiative/omi/commit/996ffffa4cfd13101a9afa6a508d2f2f12ae63d0)
and [resource](https://github.com/open-manuscript-initiative/omi/commit/ff4a8cd2c453963557ce81a54cdeb7e7d1fcff8f)
review profiles at 0.1.0. Default selection is empty; separately select
metadata (title, description, language, keywords), graph records/labels and
edges with selected endpoints, or mechanics result table rows/columns.
Review the complete exact JSON and approve its SHA-256, bound to the exact
private source and project/resource selection. Source or selection change,
project switch and closing the review invalidate approval. Save only the
approved artifact bytes; private source, internal IDs, notes, raw imports,
credentials and opaque peers are not copied automatically. The result-table
resource `org.example.result-table` exists only in temporary review source
bytes. The private evidence file carries the complete source and decision;
save it separately after warning, never include it in public output.
Resource identities outside the narrower reference profile are rejected
for this projection only. Neither this review nor a receipt proves
identity, legal authorization, anonymization, solver accuracy or external
publication. The public JSON is a candidate for deliberate disclosure;
search index, static site hosting/update, access controls and withdrawal
are still future work. Existing full backups and manuscript insertion
are independent operations; all manuscript parts remain editable.

**Acceptance and revisit.** Maintain pinned experimental source/schema and
cross-reader fixtures; test privacy exclusions, stale/scope changes,
duplicate/invalid files, recoverability, native save and linked-write
currentness, exact-byte verification, separate private/public output and
independent reference reviewer interoperability. No core manuscript,
container, project envelope, database, API-v1, PKP connector or mandatory
E02 change. The advisory SPEC observation workflow and reference suites
are not release evidence substitutes. Revisit before provider CAS,
archive/member support, new resource versions, shared decision authority,
additional output profiles, public hosting/access change or Stable promotion.
