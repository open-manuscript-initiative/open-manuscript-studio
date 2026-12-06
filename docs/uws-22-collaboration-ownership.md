# UWS-22/1 — Collaboration ownership audit

Baseline: 32e574f73a5fe87ac212f4952927bda1eda33a79 (merged UWS-21).

## Observed implementation

- `src/editor/collaborationDocument.ts`: one Y.Doc seeded with one XML fragment per study root; the ProseMirror schema carries OMI rich text, structure and reference anchors.
- `ContinuousManuscriptEditor.tsx`: Hocuspocus session, document-scoped ticket refresh, study-fragment binding, local OMI projection and separate package publishing.
- `BlockEditor.tsx`: collaboration and caret extensions; StarterKit native history disabled for collaboration. The previous incoming-content effects could replay OMI snapshots into a bound editor.
- `sharedStudySurface.ts` and `documentSession.ts`: local shared owners and history leases only; collaborative DTP remains explicitly blocked. AppLayout's routing and server access probe must remain intact.
- Server collaborationServer, collaborationTicketService, collaborationPolicy and collaborationStateStore: document-level authorization, read-only transport, periodic reauthorization and PostgreSQL snapshots; single-node deployment per ADR-024.

## First ownership boundary

Mount a distinct BlockEditor when the Y.Doc identity changes, ensuring its extension set and refs match the selected owner. Do not replay incoming OMI snapshots into a bound collaborative editor in either resume or passive reconciliation effects. Preserve local-mode synchronization and native local history. This does not grant editing authority or activate collaborative DTP.

## Remaining verification and implementation

1. Bind the session to account/tab/manuscript identity, readiness and actual authorization; avoid local fallback writes during reconnect and ticket errors. Audit initial synchronization before enabling editing, and ensure viewer UI follows server permissions.
2. Establish projection completeness for unmounted study fragments and remote changes; distinguish Yjs content from package metadata, references and revision checkpoints. Avoid stale package publication.
3. Reuse the same verified collaborative owner for presentation transitions, not a second local DTP editor. Preserve Yjs undo and awareness; no native multi-editor grouped undo for CRDT sessions.
4. Define and test document/study/role action authorization on the server before finer scopes. Existing document-wide membership is not study-level isolation.
5. Exercise two-client synchronization, stale sessions, revocation, offline recovery, semantic note/table/citation integrity and print projection under actual transport.

No protocol, database, or permission migration in this change. No claim that existing production collaboration passes a real two-client Studio test. Demo tests are not equivalent to that evidence.

## UWS-22/2d projection acceptance preflight

All expected fragments must be present, with no unknown shared roots, duplicate section/block identities or invalid hierarchy. A document-wide study is an explicit profile. The prepared candidate is read-only and bound to the exact source section array and Y.Doc instance plus the full encoded update (including delete sets). It is not a permission grant or a scholarly revision. Acceptance must recheck the active account/tab, membership and pending working changes before a separately implemented commit. Full update comparison costs O(document size); benchmark before using this on each edit. No live write or automatic checkpoint is enabled by this step.

## UWS-22/2e detached acceptance

A candidate can be explicitly accepted once against the same account, tab, manuscript object and unchanged CRDT snapshot, with current synchronization and acceptance authority supplied by the session owner. Reject pending changes and track changes. The first adapter permits existing plain-paragraph content changes only; structural edits, rich marks, reference nodes and style changes are deferred. It returns a detached revision using existing block.content.set operations with no scholarly actor attribution; it does not dispatch a store write, checkpoint or server request. A future live adapter must verify authority and semantic reference integrity, and must publish the result atomically. No automatic acceptance or approval.

## UWS-22/2f store publication boundary

The explicit acceptance action reads current session evidence from the session owner, checks authenticated account and open document, rejects pending changes, and delegates to the single-use candidate inside one synchronous Zustand update. The committed manuscript replaces the old snapshot without staging another pending event or scheduling a checkpoint. Selection of the section is preserved; positional proofing selection is cleared. This action is not yet invoked by production UI: a verified session evidence provider, reference/annotation integrity and real two-client tests are prerequisites. It does not replace server authorization.

## UWS-22/2g live evidence

The live authoring session now exposes a readAcceptanceEvidence callback bound to its account, desktop tab, manuscript, provider authentication/sync and latest server-issued ticket role/expiry. Disconnect or authentication failure invalidates evidence; scope changes invalidate it before passive cleanup. Owner/editor-only is a conservative client prerequisite, not a new server approval permission. Mobile without desktop tab identity fails closed. The callback is not yet a production acceptance command. A fresh server authorization check at explicit acceptance and semantic annotation/reference checks remain necessary; the ticket does not prove absence of revocation between checks.

## UWS-22/2h explicit command and positional integrity

Reject changed blocks addressed by annotations, proofing history, print corrections, citations/clusters, cross-reference sources or targets, named anchors or source attributions. This is intentionally conservative, not a position-remapping implementation. The explicit application command prepares a candidate before a fresh access API call, requires owner/editor membership and revalidates the live session and candidate after the response. It only commits local scholarly state, not workflow approval or shared package publication. No UI trigger yet: existing collaborative onUpdate still stages local working changes and must be reconciled with explicit acceptance before enabling the command. Server membership checks are not a transactional revocation guarantee.

## UWS-22/2i staged separation of revision paths

An experimental sessionStorage switch `omi.experimental.explicitCollaborationAcceptance=true` selects a read-only synchronized editor path. In that path BlockEditor onUpdate bypasses both local projection callbacks and reference reconciliation; StudyEditor independently rejects legacy staging and the automatic shared-package publisher is skipped. Existing default sessions retain legacy behavior. This is a safe transitional preview, not a fully isolated document-wide read-only permission mode: independent metadata and structural controls are not yet coordinated. Do not enable for production editing until the explicit acceptance control, command guards and real transport tests are implemented. The source-contract regression checks the routing boundaries, not runtime synchronization.

## UWS-22/2j experimental explicit acceptance control

The opt-in read-only authoring surface exposes a deliberate local text acceptance button. The click handler checks active evidence, pending local changes and suspension; a synchronous in-flight ref rejects overlapping clicks. The command performs the existing fresh membership and exact snapshot checks. Results are scoped to the current account/tab/manuscript session and distinguish local acceptance from publication. Volume insertion/import controls on this surface are hidden and their handlers guarded in explicit mode. Other metadata and semantic commands are not yet coordinated; this is not a document-wide read-only security boundary. Existing default sessions are unchanged. The new source-contract test does not establish real transport behavior; two-client runtime validation remains required. UI copy is available in English, Hungarian and German with English fallback.


## UWS-22/2k local semantic command coordination

An active experimental authoring session acquires a manuscript-scoped, reference-counted mutation lease. Selected store and application command callbacks reject local metadata, proofing, note, citation, cross-reference, visual block and section mutations while the lease is active. Navigation, document switching and existing pending-work checkpoint/discard paths are retained. The explicit acceptance command remains separate. This is a conservative local command guard, not a server permission or complete document-wide read-only mode: other action modules, async imports, UI affordances and initial connection/lifecycle transitions require further audit. Existing non-experimental sessions are unchanged. Tests cover lease identity, independent release and selected source boundaries, not live transport.


## UWS-22/2l probing and asynchronous study import

Experimental mode acquires the manuscript mutation lease during unresolved capability and membership probes, retains it across membership refresh and shared-session disconnect, and releases it on definitive disabled capability or explicit local non-membership. Study insertion/import affordances are hidden during this lock. The study import captures the original manuscript before reading the file and rechecks the open document, object identity and lease before and after asynchronous asset writes and at final state mutation. Asset payload writes already completed before cancellation are not rolled back. This is not a full command inventory or server permission mechanism; other asynchronous imports, toolbar affordances and actual transport tests remain outstanding.


## UWS-22/2m reactive formatting and additional local commands

The manuscript lease now exposes a reactive boolean for formatting controls. Header and floating formatting surfaces suppress editing when locked. Additional clipboard, bibliography, localized metadata, document profile, publication frames/matter/template/profile and language mutation callbacks reject changes at the store boundary. Cross-block deletion and custom paste prevent default handling on the guarded routes; cross-block cut does not remove content when blocked. Copy remains available. This is not a complete shortcut/menu or asynchronous asset audit; native editor behavior and two-client transport still require runtime tests. The feature remains experimental.


## UWS-22/2n asynchronous visual asset and canonical projection guards

Visual import and image conversion revalidate the original open manuscript object and experimental lease after asynchronous boundaries. The visual insertion surface displays a lock message and guards generated-list writes. Canonical continuous projection and coordinated volume publication reject writes while the lease is active. Already-written asset payloads are not rolled back; pending import previews and other global menu/shortcut paths require additional lifecycle and integration tests. The experimental flag is sampled at authoring mount to avoid the exhaustive-deps lint error in 2l; changing the sessionStorage flag requires remounting. No server policy changes or default activation.


## UWS-22/2o history, insertion and replacement commands

Shared editor history adapters recheck the manuscript lease before execution, and the header insertion trigger is disabled while locked. Ctrl/Cmd+H opens read-only Find instead of Replace; both replacement handlers independently check the live lease. Paragraph split/merge and the Studio translation adapter reject local mutations. Native editor shortcuts, remaining menu actions and real multi-client transport still require runtime audit. These guards do not change server authority or enable collaborative DTP.


## Production evidence, 2026-12-06

Operator-reported production shared editing succeeded after provisioning the missing /collaboration/ws proxy to port 3022. The REST chat had already worked. See ADR-024 for the deployment runbook and handshake gate. This does not certify the experimental explicit-acceptance path, concurrent editing, reconnect, revocation, or crash recovery; retain those as separate acceptance checks.


## UWS-22/3a production transport integration harness

The new collaboration-two-client test starts the actual production Hocuspocus server on an OS-assigned loopback port and uses two independent Yjs documents and providers. The test injects isolated synthetic ticket and in-memory persistence adapters; no production users, secrets, database or external host are involved. It waits for both authentication and initial synchronization, checks bidirectional sequential text updates, and checks that the saved snapshot includes both contributions. The existing test:collaboration-invitations command runs this test in the standard main-target CI gate. This is a protocol-level test, not yet a real PostgreSQL, invitation API, browser UI, concurrent-conflict, restart or revocation test. Those remain separate acceptance stages. CI execution must succeed before treating this evidence as validated.


## UWS-22/3b concurrent transport convergence

The two-client production transport harness now issues same-position inserts from independent clients in a single event-loop turn, verifies both local pre-delivery states and accepts either deterministic CRDT ordering only if both contributions survive and both clients agree. Concurrent deletion of the same original range must remove that range exactly once. The test then compares Yjs state vectors and verifies the stored snapshot against the final converged text. This is synthetic plain-text protocol coverage; structured editor content, actual PostgreSQL durability, disconnect/reconnect and browser behavior remain separate test stages. The test is not considered validated until its CI execution passes.


## UWS-22/3c retained-document reconnection

The production transport test deliberately disconnects the editor provider while retaining its Y.Doc. The connected owner edits and the isolated editor creates a separate local contribution. The test checks that the online contribution reaches the snapshot store without reaching the disconnected client, then explicitly reconnects the editor, awaits authentication and synchronization, verifies both contributions and state-vector agreement, and checks delivery of a new post-reconnect edit. This tests controlled transport reconnection and retained in-memory document recovery, not automatic retry after an unexpected network outage, application restart, permission to edit offline in the production UI, durable offline queues, or expired/revoked ticket recovery. Those boundaries remain open. No editor or authorization behavior is changed. Runtime CI evidence is required.


## UWS-22/3d server lifecycle and snapshot restoration

The production transport harness now destroys both original providers and Y.Docs, stops the production server, starts a new server instance on a dynamically assigned port, and connects two fresh empty clients. Both must recover the previously saved text and Yjs state vectors from the isolated snapshot adapter, without any surviving client reseeding the room. A subsequent edit must propagate and reach the snapshot store again. This verifies the server lifecycle and snapshot restoration contract using an in-memory adapter retained by the test process. It does not establish real PostgreSQL durability, independent OS process restart, abrupt crash recovery, or recovery of unflushed updates. These require additional database-backed and process-level acceptance tests. Runtime CI evidence is pending.


## UWS-22/3e live authorization boundaries

The production transport harness changes the active editor's synthetic authoritative membership to VIEWER, attempts a local update on the still-connected client, and requires that only an authorized owner update reaches the authoritative snapshot. A fresh viewer must receive the authorized text without the rejected update. Removing that viewer's membership then exercises live message reauthorization: the connection must lose authenticated readiness and a subsequent owner update must still persist without either rejected contribution. The fixture emulates membership changes at the ticket-service boundary; it does not exercise the real invitation API, PostgreSQL membership writes, UI affordances, or expired-ticket renewal. No production authorization logic is weakened or changed. Runtime CI evidence is required.


## UWS-22/3f structured projection convergence

The document-session suite now exercises two Yjs replicas initialized through the actual OMI collaboration schema. Independent heading-text and visual-table payload changes converge through exchanged CRDT updates; projection must preserve existing block and section identities, bold formatting, footnote/endnote anchors, citation and cross-reference anchors, and the changed table payload. Projection must not mutate source sections or either replica. Duplicate structural block identities must be rejected. This is a schema/projection test without a browser or network connection; it does not establish live collaborative editing of annotation bodies, bibliography records, simultaneous per-cell table changes, or creation/deletion of structural identities. Visual tables are represented by a single attribute, not a cell-level CRDT. Runtime CI evidence is pending.


## UWS-22/3g collaborative workspace transition boundaries

The document-session suite now exercises manuscript/proofreading transitions with a collaboration-owned editor port, a genuine Yjs remote update and OMI projection, and a simulated owner dispatch of the corresponding ProseMirror change. The same editor state and history owner must survive presentation changes without additional transactions or CRDT mutations. Stale state and stale tab leases must reject dispatch, and editable publication transitions must remain blocked for the collaborative owner. This test covers the workspace ownership contract, not mounted React/Tiptap provider lifecycle or live browser view switching; it does not enable collaborative DTP. CI execution is pending.


## UWS-22/3h transport feedback

Shared authoring now reports connection, authentication/synchronization progress, synchronized state, a 15-second slow synchronization warning, interruption, authentication failure and unavailable access. Feedback is scoped to the current account/tab/manuscript/refresh identity; stale callbacks are ignored and the deadline is cleared on teardown. Local nonmembers do not receive a shared transport banner. Messages are available in English, Hungarian and German with English fallback. The status is accessible via a polite live region and does not display raw ticket errors. It reports transport synchronization rather than durable storage or confirmation of every pending update. The change deliberately does not recreate the Y.Doc on failure, grant offline writes, alter authorization or force reconnection. Unit and source contracts cover messages and lifecycle boundaries; mounted browser event-order and network fault testing remain outstanding. CI evidence is pending.


## UWS-22/3i bounded multi-client load regression

The production transport test suite includes an isolated six-client load scenario using a 262,144-byte ASCII synthetic manuscript (8,192 repeated 32-byte paragraphs) and 12 rounds of concurrent same-position insertions (72 contributions). Every participant must synchronize the initial document, converge after every round, preserve the original text and each contribution exactly once, agree on state vectors, and restore the final content from the snapshot adapter. The test emits machine-readable diagnostics for initial catch-up time, median/p95/maximum round convergence time, snapshot size, and process RSS/heap deltas. Timings include polling and are observations, not production SLAs; memory deltas describe the combined test process and may reflect garbage collection. Generous bounded deadlines detect stalled regressions without imposing hardware-specific performance targets. The test uses loopback transport, mock membership and an in-memory snapshot adapter. It does not measure browser rendering, PostgreSQL I/O, WAN latency, sustained production concurrency or memory leaks. CI execution and baseline measurement are pending.


## UWS-22/3j integration and release acceptance

Integration candidate: PRs #1320–#1328, cumulative branch, targeting main. As observed on 2026-12-06, #1320 passed all 19 reported workflows; #1321–#1324 passed their three reported stacked-branch workflows. Later stacked-branch checks were still running. These results do not prove that the cumulative collaboration test suite passes. The main-target integration candidate requires its own full CI run.

| Acceptance area | Automated evidence in this candidate | Remaining release evidence |
| --- | --- | --- |
| Transport | Actual production server with two loopback providers | Full cumulative CI and mounted two-account browser test |
| Concurrent edits | Same-offset insertions, overlapping deletions, state agreement | Real editor transactions and long manuscript browser convergence |
| Reconnect | Controlled disconnect with retained Y.Doc | Unexpected network interruption, automatic retry, ticket renewal |
| Persistence | Snapshot restoration after server-instance restart | Real PostgreSQL, separate process restart and crash recovery |
| Authorization | Synthetic live downgrade and revocation | Real API membership changes, revoked ticket reconnect denial |
| Structured content | OMI schema projection, stable identities and anchors | Browser editing, note bodies, bibliography, cell-level merging |
| Workspaces | Session ownership and simulated remote dispatch | Mounted view transitions; collaborative editable DTP remains blocked |
| Feedback | Localized messages and scoped source contracts | Browser event ordering, interruption and recovery states |
| Load | Six clients, 256 KiB seed, 72 insertions, diagnostics | Measured CI baseline, representative staging workloads and database I/O |

### Integration merge gate

- Run the full main-target CI/CD, CodeQL, readiness and other required checks on the final candidate SHA. Inspect the actual collaboration test output, not merely unrelated green workflows.
- Require successful execution of `npm run test:collaboration-invitations` and the normal `npm test` suite, including both new transport scenarios and structured/session/feedback regressions. Record load diagnostics without treating them as production SLAs.
- Keep existing permission boundaries and experimental explicit acceptance defaults unchanged. Do not enable collaborative editable DTP or claim durable offline editing.
- Merge only after required checks pass and conflicts are resolved. Close superseded stacked PRs only after verifying that their changes are included in main.
- After deployment, verify the production WebSocket handshake gate and perform a two-account smoke test on a synthetic manuscript, without private or real editorial content.

### Separate production release gate

Use a non-production environment with a real PostgreSQL database and two isolated accounts. Exercise parallel edits, unexpected disconnect/reconnect, graceful process restart, controlled crash recovery with documented durability limits, live role downgrade/revocation through the API, and browser workspace transitions. Confirm authoritative content and permissions from fresh clients rather than relying on local display. Capture load metrics and repeat on representative documents. Document unsupported semantic operations, particularly whole-table attribute conflicts, and keep editable DTP gated until its shared ownership design is verified.

This integration closes the planned implementation sequence, not production certification. Evidence remains pending until the relevant checks actually execute successfully. No version bump or deployment is implied.


## UWS-22/4a collaborative publication ownership contract

The collaborative publication registry is a runtime-only foundation for binding future DTP operations to the existing authenticated Y.Doc. It requires current account, tab, manuscript, authenticated and synchronized owner/editor evidence and an unexpired ticket. Only one binding may exist per registry; stale bindings, replacement documents and mismatched identities are rejected when rechecked. Release is generation-specific. The registry neither creates a Y.Doc nor writes to it. This is not a server permission grant, and it is not yet wired to mounted DTP.

Architecture decisions:

- Text remains under the existing Yjs/ProseMirror collaboration owner; no second text store or competing undo history.
- Table cells, style properties and frame properties need granular shared identities and typed operations. Existing whole-table attributes are not treated as safe concurrent cell storage.
- Page topology, master-page assignments and linked-frame graph changes require coordinated validation of invariants and conflict handling.
- Pagination, line breaking, running heads and other layout results are derived from shared inputs and a compatible rendering environment; do not synchronize generated pages as independent editable state.
- Output is bound to an explicitly accepted revision, assets, fonts, renderer version and print settings; transport synchronization alone is not release approval.
- The current strict projection rejects unknown Yjs roots. Future typed shared metadata must have explicit versioned migration, validation and compatibility handling before such roots are introduced.
- Keep desktop collaborative editable DTP blocked until the adapter, server authorization, undo and integration gates are implemented and tested. Read-only presentation and existing local DTP behavior remain unchanged.

Next: define a transaction boundary that checks live evidence and stale state, delegates to the existing owner, and rejects unsupported mutation domains. Browser lifecycle, server integration and cross-client DTP tests remain future work. CI evidence for this contract is pending.


## UWS-22/4b collaborative publication transaction boundary

The prototype command router prepares a single-use token against the existing collaboration text owner and its exact EditorState. Dispatch requires current registry evidence, the same owner object, matching tab/manuscript/Y.Doc identity and unchanged editor state. Only the text domain is delegated; granular style, cell, frame and coordinated page topology operations require separate typed adapters. Derived layout and revision-bound output are not mutation targets. Unsupported domain attempts do not consume the text token; an attempted text dispatch consumes it even when rejected. The router introduces no independent store, history or Yjs owner. Tests use an existing editor-port fixture and exercise stale state, owner replacement, revocation, release and replay. This is not a semantic validator of arbitrary ProseMirror transactions, a server authorization grant or a mounted DTP adapter. Editable collaborative DTP remains disabled. CI evidence is pending.


## UWS-22/4c experimental publication style property overlay

A detached experimental adapter uses a versioned flat Y.Map keyed by existing style ID and scalar property. Independent property changes converge without replacing the complete style definition; concurrent writes to the same property use Yjs deterministic conflict resolution. Explicit null removes the local property override and leaves the existing inheritance chain intact. The adapter validates supported scalar values, rejects unknown IDs and malformed remote entries, validates the fixed baseline inheritance topology, and rechecks the verified binding. It never mutates the baseline collection. The initial subset covers font family/size/weight/style, line height, alignment, spacing, tracking and hyphenation in the existing paragraph-style model, including its character formatting properties. Standalone named character-style definitions, nested properties, creation/deletion, concurrent inheritance topology changes, baseline revision negotiation and granular undo are not implemented. Both clients must start with the same accepted baseline. The new shared root is deliberately not mounted in production because the existing strict projection rejects unknown roots; schema migration and server validation are required before activation. Tests exchange real Yjs updates without network/browser integration. CI evidence pending.


## UWS-22/4d experimental cell-level table overlay

A detached versioned Y.Map stores independent plain-text cell replacements keyed by existing block ID and immutable baseline row/column coordinates. Peers must start with the same accepted table baseline and topology. Different cells and tables converge independently; concurrent replacement of the same cell uses deterministic Yjs conflict resolution, not character-level merging. Projection preserves baseline formatting, styles, widths, headers, merges and rich cell documents. Rich cells and covered merge positions cannot be overwritten by this adapter. Invalid coordinates, nonrectangular baselines, overlapping/out-of-bounds merges, unknown IDs, oversized replacement strings and malformed remote entries fail closed. Local mutations require a current verified binding. The adapter does not edit row/column topology, rich cell text, per-cell formatting or create/delete tables. Coordinate identities are only stable within the fixed baseline; revision negotiation and stable row/column identity migration are prerequisites for structural editing. The new shared root remains detached from production until explicit schema migration, validation and server integration are available. Tests exchange two Yjs replicas without mounted editors or network. CI evidence pending.


## UWS-22/4e experimental page master overlay

The detached named-master adapter overlays twenty scalar page geometry, margin, spread, bleed, crop mark and running-header properties on a fixed accepted page-style collection. It reuses the existing publication page-style validator for both local proposals and complete merged projections. Separate edits may each be valid while their combined geometry leaves insufficient printable area; the merged projection then fails closed on every replica. Invalid remote values, unknown master IDs and noncanonical keys are rejected. The adapter does not change section assignments, printed-page ranges, inserted-page anchors or master creation/deletion, and never modifies its baseline. Shared root migration, matching baseline revision evidence, coordinated topology changes and explicit conflict recovery are required before production integration. In particular an invalid merged projection blocks subsequent local writes through this prototype; a recovery protocol must be added before activation. Tests cover two Yjs replicas, preservation of topology, and incompatible concurrent margins. No mounted DTP or server permission changes; CI evidence pending.


## UWS-22/4f experimental frame property overlay

The detached versioned frame overlay stores independent geometry properties (position, dimensions, rotation), names and rectangle/ellipse shape changes keyed by existing frame identity. It reuses validateFrameLayout for local proposals and complete remote projections. Text story contents, links, source block references, object styles, page assignments and stacking order remain fixed to the accepted baseline. Automatically generated continuation frames are not editable through the overlay; polygon outline changes require coordinated geometry. Invalid values, unknown frames and unsupported remote keys fail closed. Concurrent writes to different properties or frames converge; same-property conflicts use deterministic Yjs resolution. Multi-property transforms such as proportional scaling and anchor-preserving resize are not atomic in this prototype and require a coordinated transaction protocol. The shared root remains detached from production pending versioned baseline negotiation, server validation, conflict recovery and mounted integration. Tests cover two Yjs replicas, preserved linked stories and graphic sources, invalid geometry and prohibited topology updates. CI evidence pending.


## UWS-22/4g experimental derived layout snapshots

A detached coordinator prepares all four validated overlays (paragraph style properties, table cells, page masters and frame properties) against a fixed accepted baseline revision and caller-supplied rendering environment identifier. An invalid domain rejects the whole snapshot. Consumers receive detached copies, and the snapshot checks complete Yjs update bytes including deletion sets, current session evidence, baseline revision and rendering environment before reading inputs and before and after deriving frame flow with the existing flowFrameStories engine. Derived layout is not written to Yjs. Two-replica tests exercise combined inputs, same-measurement frame-flow convergence, read isolation and invalidation during a remote update. The renderer identifier is supplied, not independently verified; full-document pagination, actual font metrics, hyphenation parity, text-fragment projection, baseline negotiation, asynchronous worker integration and mounted DTP remain pending. The prototype is not a guarantee of pixel-identical rendering across devices and does not activate collaborative DTP. CI evidence pending.


## UWS-22/4h experimental conflict recovery and local undo

The page overlay separates structurally well-formed candidate reads from validated projections. A geometry conflict caused by concurrent scalar edits can be explicitly repaired with a multi-property patch to one existing master. The complete candidate must pass the existing validator before any shared write, and the binding must still be current. Normal writes remain blocked while the merged projection is invalid. The repair preserves unrelated values and uses a single Yjs transaction. This is not a distributed lock: another concurrent repair can introduce a further conflict. Malformed remote entries and conflicts spanning multiple masters are not recoverable through this narrow adapter.

The detached publication undo manager scopes its history to the four experimental overlay maps and their local transaction origins, with one capture per transaction. Remote provider updates and existing authoring text history are excluded. Undo/redo recheck the current verified binding and are disabled after disposal. The history must be created once before edits, disposed on owner replacement, and not treated as durable history. Yjs undo may reintroduce incompatible geometry, so the existing complete projection validation remains mandatory. Tests cover two-replica repair convergence, unrelated property preservation, local undo/redo, remote/text isolation and role downgrade. Production server authorization, repair coordination, user-facing conflict UI, schema migration and mounted lifecycle are still pending. No editable DTP activation; CI evidence pending.


## UWS-22/4i multi-replica DTP regression

The combined regression uses three independently editing Yjs replicas with distinct account/tab identities and a fourth late-joining replica restored from a complete shared update. It exercises concurrent edits across all four publication overlays, out-of-order delivery and duplicate replay, identical projected inputs and synthetic frame flow, and state vector agreement. A local cell undo must preserve other clients' edits and invalidate an older layout snapshot even when the state vector is unchanged by the deletion. A fresh replica restores the complete update, and simulated viewer downgrade blocks further writes, layout snapshots and undo. Noncanonical style property keys are rejected consistently with other overlays. This test is in-process and uses synthetic session evidence and font measurement; it does not exercise production transport, real account authorization, PostgreSQL, actual fonts, mounted DTP or full publication pagination. CI execution remains to be verified on a cumulative main-target candidate. No production activation.


## UWS-22/4j cumulative integration and activation gates

The cumulative candidate includes PRs #1330–#1338. On 2026-12-06 the final stacked head d4474d0c789d218a45a1fbeacc2bc4043b13fa5d was 29 commits ahead of main and zero behind, with all 13 reported workflows successful. Those workflows do not establish that the normal main-target CI/CD, CodeQL, readiness or the complete workspace test suite has executed on this integration candidate.

| Area | Candidate implementation | Required before production activation |
| --- | --- | --- |
| Ownership and text commands | Verified binding and single-use dispatch prototype | Mounted owner lifecycle, semantic transaction validation, actual permissions |
| Styles | Scalar property convergence on fixed catalog | Baseline negotiation, named character styles, nested properties and topology |
| Tables | Independent plain-text cell replacement | Stable row/column IDs, rich cell editing, structural operations |
| Page masters | Validated scalar changes and explicit geometry repair | Coordinated assignments/topology and concurrent repair handling |
| Frames | Validated geometry changes on fixed story graph | Coordinated transforms, linked story editing and source asset lifecycle |
| Layout | Combined snapshots and synthetic frame flow | Full manuscript projection/pagination, measured rendering parity and worker integration |
| Undo and access | Local overlay history and runtime role checks | Mounted lifecycle, server-side authorization and conflict UI |
| Convergence | Four in-process replicas with late join, replay and deletion | Real multi-account browser, network interruption, database durability and process recovery |

### Merge gate

- Run full main-target CI/CD and all required security, readiness and integration workflows on the final candidate SHA.
- Verify actual execution and successful completion of the normal npm test suite, including tests/uws-document-session.test.ts, and existing collaboration transport tests. Do not equate unrelated green stacked workflows with this evidence.
- Keep production collaborative editable DTP disabled. Preserve existing local DTP and shared authoring behavior; do not introduce experimental roots into a production document.
- Verify the cumulative branch includes each original PR before merge. Close superseded PRs only after verifying their commits or equivalent content in main.

### Separate activation gate

Define a versioned shared metadata schema and authoritative baseline revision negotiation; reject mismatched or unsupported clients. Integrate server-side authorization, limits, validated writes, durable snapshots and migrations without weakening the existing strict manuscript projection. Bind the mounted DTP surface to the existing collaborative owner and verify undo routing, reconnect, role changes, read-only presentation and stale work cancellation. Use real accounts and a staging PostgreSQL deployment for end-to-end testing, including conflict repair and representative long manuscripts. Verify font/asset/renderer identity and full pagination before claiming cross-device layout consistency. Final output must be tied to an explicitly accepted revision and independently validated.

This candidate completes the planned detached prototype sequence, not production readiness or activation. No version bump, production enablement or deployment is included.


## UWS-22/5a versioned publication metadata root contract

The shared client schema centralizes the four existing overlay root names and introduces a manifest root, omi:publication-metadata:v1, with exactly two fields: schema (omi:collaborative-publication:1) and baselineRevisionId (nonempty bounded string). Structural inspection distinguishes legacy study-only documents, supported manifest-bearing documents, and invalid or unsupported root sets. All expected study roots must exist; duplicate or reserved study names, unknown roots, orphan overlays and unsupported manifest versions are refused. Overlay roots are optional until written; their payloads require separate validation. Explicit manifest initialization is limited to detached legacy documents under caller-controlled migration coordination; it is not an authoritative migration or concurrency protocol. Resolving known Yjs constructors may materialize received generic shared types but does not intentionally write CRDT content.

The existing production manuscript projection is unchanged and continues to reject extra roots. The manifest is not proof of baseline equivalence or permission, and a mutable Y.Map cannot establish trusted server metadata. Server-controlled baseline negotiation, payload/type validation (including adversarial serialized root content), authenticated migration and persistence remain activation prerequisites. Tests cover legacy acceptance, initialization, round-trip inspection, unknown versions and roots, orphan overlays and wrong local manifest type. CI evidence pending. No production activation.


## UWS-22/5b baseline revision agreement

The client agreement contract compares separately supplied server authority, loaded baseline identity and shared manifest. It requires a current collaboration binding, matching account and manuscript identifiers, supported schema, unexpired authority, identical revision ID, lowercase SHA-256 digest and study-root set, and a valid manifest-bearing document with the same revision. Legacy, unsupported, missing and mismatched evidence fails closed with explicit status codes. The binding-scoped guard captures the loaded baseline and rechecks the supplied evidence at every use; observed invalidation or explicit disposal is terminal for that guard. Fresh agreement is required after an observed interruption. This guard can be passed as the existing overlay/undo/layout current-binding predicate; the regression demonstrates guarded style mutation and denial without CRDT changes.

This is a client-side contract, not an implemented authenticated server endpoint. The caller must compute the digest over the actual immutable baseline bytes and obtain authority from the authenticated server; a supplied digest alone does not establish equivalence. No canonical serialization or digest-generation protocol, server persistence, mounted lifecycle, server-side enforcement or production activation is introduced here. Continuous invalidation between checks requires mounted lifecycle integration. CI evidence pending.


## UWS-22/5c detached server update policy

Server-side authority derives SHA-256 from supplied immutable baseline bytes and requires current OWNER/EDITOR membership evidence with both edit-content and edit-metadata actions, matching principal/document and a bounded expiry. The detached update preflight checks input and encoded state size, clones the current CRDT, applies the proposed update only to the clone, checks expected roots and manifest, and requires a caller-supplied complete semantic projection validator. Manifest changes observable by the map observer or changed manifest values are rejected. A full encoded-state comparison identifies stale preflight results, including deletions. The existing transport and persistence paths are unchanged.

This is not yet a production enforcement boundary. The caller must obtain fresh authoritative membership and baseline bytes, verify actual baseline serialization, implement complete adversarial payload/type validation (including hidden or pending CRDT structures), and serialize validation and commit with all concurrent writes. The returned state check is not an authorization renewal or atomic commit token. The preflight size checks are not a complete resource-exhaustion defense. The semantic validator used in regression tests is synthetic; it does not certify the full OMI model. The manifest observer does not prove that every possible historical or pending CRDT mutation was absent. The v1 identifiers are mirrored in the server build; shared schema parity needs explicit contract testing. No new endpoint, WebSocket hook, migration or production activation is enabled. The regression is registered in the existing collaboration invitation test suite; CI evidence pending.


## UWS-22/5d detached publication persistence

An additive PostgreSQL migration introduces collaborative_publication_baselines, one record per existing collaborative document. It stores a schema identifier, immutable baseline revision and bytes, SHA-256 digest, expected study roots, a binary publication snapshot and monotonic state version. The foreign key cascades on document deletion. The migration does not copy, modify or replace existing document packages or legacy Yjs snapshots. Initialization uses createMany with skipDuplicates; an existing baseline is never implicitly replaced. Loads verify the stored baseline digest, supported schema and bounded fields, and return detached byte copies. State saves use a single conditional updateMany matching document, schema, revision, digest and version and atomically increment the version; a stale writer must reload and revalidate instead of overwriting newer state.

The storage adapter does not authorize users or validate the semantic validity of initial or subsequent CRDT bytes. Only a future trusted service may invoke it after complete validation and authorization. Initial publication state creation, canonical baseline serialization, migration of individual existing documents, revision rollover, live transport routing and cross-store acceptance coordination remain pending. The database migration is additive, not an automatic migration of user content. The registered tests exercise a mocked Prisma adapter, not real PostgreSQL locking, migration deployment or process restart. Real database integration tests and backup/rollback procedures are required before activation. CI pending. No production transport changes.


## UWS-22/5e detached DTP session controller

The controller composes the existing four overlays, revision guard, derived layout coordinator and local publication undo manager under a single disposable session. It checks revision identity before initialization and requires current agreement and a valid combined layout before ordinary commands. Page conflict repair and history remain available while the agreement is current, even if the combined layout is invalid; their results require subsequent projection validation. Status distinguishes ready, invalid-layout, stale and closed. Disposal permanently invalidates the guard and releases the undo manager. Text remains under its existing owner. The regression exercises all four supported command domains, stale snapshot invalidation, undo/redo and terminal revocation.

This is a detached controller, not a mounted React DTP surface. The caller must supply a layout baseline decoded from verified immutable bytes, obtain authenticated authority, and ensure a single controller per owner with disposal on every disconnect, owner replacement and unmount. The current controller checks agreement at operation boundaries, not continuously. It does not submit updates through a validated server endpoint, guarantee atomic multi-domain commands, verify baseline digest against actual layout contents or introduce a production enablement path. Ordinary commands do not fallback to local manuscript mutation. Complete projection validation and lifecycle integration remain required. CI pending.


## UWS-22/5f reactive publication feedback

The detached feedback store exposes stable snapshots for a future React useSyncExternalStore consumer. It distinguishes connecting, synchronizing, unauthorized, expired, revision-required, layout-blocked, editable and closed states. Yjs update events and caller-provided connection notifications refresh the snapshot; an expiry timer covers the supplied connection deadline even without document edits. Equivalent snapshots preserve object identity. Normal editing is disabled outside editable status, while scoped history availability remains visible during invalid-layout recovery. An observed disconnect, loss of synchronization, authorization failure, expiry or stale revision disposes the command session; reconnect cannot reactivate it. A fresh verified session is required. Disposal removes the document listener, connection subscription and timer.

This store is not mounted in the production interface. Connection evidence must be supplied by the actual owner, including authority expiry and permission changes; the timer is not an authoritative server clock. Feedback does not certify server receipt or durable persistence. No presence indicators, translation strings or actual transport bindings are introduced. Regression tests exercise event-driven transitions, stable snapshot identity, undo availability, conflict status, reconnect and cleanup with simulated connection evidence. CI pending.


## UWS-22/5g geometry conflict review contract

The page overlay exposes a detached invalid candidate only when it is structurally readable but fails complete page-style validation. The session exposes prepareConflictReview, which reports affected named masters, available width and height in millimetres and the existing 10 mm minimum. It captures the complete Yjs update including deletion sets and requires current revision authority. Confirmation is single-use, checks that the reviewed state is unchanged, and delegates to the existing validated single-master repair. Cancellation consumes the review without writing. Concurrent edits invalidate outstanding reviews. A new review is required after rejected or stale confirmation. Tests cover insufficient page area, invalid proposals, preservation of unrelated remote changes, cancellation, revocation and repeat confirmation.

This is a review/controller contract for a future user-facing dialog, not a mounted React interface. The direct repair method remains a detached prototype. Malformed payloads, conflicts in other domains and repairs spanning several masters remain outside this narrow recovery mechanism. No automatic adjustment, distributed transaction lock or server-side repair enforcement is introduced. CI pending.


## UWS-22/5h revision-bound asynchronous layout jobs

A detached latest-request-wins job coordinator consumes the existing validated layout snapshot and passes detached inputs plus an AbortSignal to an asynchronous renderer. Every Yjs update invalidates outstanding and previously completed results; a newer request supersedes the older request even when its renderer ignores cancellation. Completion and subsequent reads recheck snapshot currency, including the binding, revision, full CRDT state and rendering environment. Returned results are detached copies. Outcomes distinguish ready, blocked, stale, failed and closed. The session owns job disposal, and disposing the session removes update listeners and aborts active tasks. Tests exercise out-of-order completion, remote invalidation, environment changes, errors, result isolation and disposal.

This is scheduling and stale-result protection, not a complete document pagination implementation. The existing snapshot still lacks full projected text, asset and font identity verification, and the renderer is caller supplied. No actual pagination worker, mounted preview, debounce, production transport or output acceptance is introduced. Cancellation is cooperative; a renderer that ignores its signal may continue consuming resources but cannot return a current result through this interface. The UI must refresh on invalidation and recheck before publishing results. CI pending.


## UWS-22/5i integrated multi-client session regression

The integrated regression starts independent Yjs replicas from one versioned seed and uses the actual detached session, revision guard, overlays, feedback, conflict review and asynchronous layout coordinator. It exchanges encoded updates, verifies concurrent geometry conflict detection on two peers, rejects ordinary editing during the conflict, confirms a repair, and checks convergence and late joining. Remote frame edits invalidate a pending render, and disconnect disposes the session and aborts another render. Reconnect requires a fresh session; revocation blocks further editing/history/layout while another authorized peer remains usable. A fresh replica restores the current shared state.

The test is registered through the existing workspace test suite. It runs in process with synthetic account authority, connection notifications, baseline digest and renderer. It is not a Playwright browser test, production WebSocket DTP test or real PostgreSQL integration test. Mounted DTP UI and authenticated publication transport do not yet exist; a browser acceptance test of those paths must follow their implementation. CI pending. No production activation.


## UWS-22/5j cumulative integration and activation gates

This main-target candidate combines PRs #1340–#1348. The stacked head 07a82cf13eac83504356bf84c8c616b43d7fd8e2 was 40 commits ahead and zero behind main on 2026-12-06. At inspection the OMI-SPEC-320 workflow was successful and the iOS simulator and press PDF workflows were still running. This is not evidence that the full main-target CI/CD or collaboration regressions have passed.

### Merge acceptance

- Verify full main-target CI/CD, security and readiness checks on the final candidate SHA, including Prisma generation, server TypeScript compilation, normal workspace tests and the collaboration invitation suite (including publication update and baseline-store regressions).
- Verify the additive migration on a disposable PostgreSQL database containing existing collaboration records; confirm existing package and state bytes remain unchanged and test the compare-and-swap behavior under real concurrent writes.
- Keep production collaborative DTP disabled. Do not initialize publication manifests in legacy documents or route legacy clients into the detached publication state store.
- Verify all original changes are included in main before closing superseded stacked PRs.

### Outstanding production implementation (not satisfied by this candidate)

| Area | Remaining work |
| --- | --- |
| Canonical baseline | Define and implement immutable serialization and actual digest verification on both client and server; bind the DTP model to the verified bytes. |
| Server authority | Authenticated revision and update endpoints, fresh membership checks, complete semantic and adversarial CRDT validation, resource limits, serialized application and durable acknowledgement. |
| Persistence | Real PostgreSQL migration and concurrency testing, document-specific initialization, revision rollover, backup and recovery; coordinate legacy and publication state without data loss. |
| Mounted workspace | Integrate the guarded session with the existing DTP surface, enforce one owner, prevent local fallback, and synchronously dispose on lifecycle changes. |
| Feedback and conflict UI | Bind actual provider events, localize messages, expose presence and distinguish local edits from server acknowledgement; mount explicit conflict review and recovery. |
| Full pagination | Project complete text and layout inputs, verify assets/fonts/rendering environment, connect the actual worker and preview; test long manuscripts and accepted-revision output. |
| End-to-end | Two real browser accounts and authenticated transport, reconnect, role revocation, conflict repair, concurrent writes, process restart, and verified output. |

The detached regression suite is necessary but insufficient for release acceptance. Do not enable production collaborative DTP based on this integration candidate or green CI alone. Existing local DTP and shared manuscript authoring must remain unchanged. No version bump, production enablement, server deployment or data migration is included.
