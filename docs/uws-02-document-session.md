# UWS-02 — Shared editor session ownership prototype

Depends on UWS-01 (#1217); tracking issue #1216. This is a tested-in-CI candidate contract, not production wiring. No existing editor is replaced or disabled in this package.

## Evidence and decision

- `src/services/documentSessionManager.ts` owns tab identity, working manuscript, pending change set, proofing selection and recovery; `src/app/documentSessions.ts` adapts the active Zustand store. Tab activation currently checkpoints. A workspace change must NOT call tab activation or checkpoint.
- `ContinuousManuscriptEditor` creates a document-wide BlockEditor for a study, but separate study-scoped editors for a volume. Progressive mounting is used for larger volumes. PublicationDocumentCanvas creates a separate whole-document BlockEditor for print. Both use build/projectContinuousManuscriptDocument and stageContinuousDocumentChange, but sharing OMI state is not sharing ProseMirror state or plugin history.
- `BlockEditor` uses StarterKit history for local edits and Collaboration/Yjs for collaborative edits (local undo disabled). Suspension currently unregisters focus targets, freezes external updates and remaps selection when resumed; it does not transfer undo history. Collaborative study editors deliberately continue synchronization when hidden. Neither a whole-document setContent nor serializing undo transactions into OMI is an acceptable history-preservation strategy.
- Preserve the existing editor state/transaction owner and switch presentation rather than copying content. Reuse the canonical OMI projection and existing document manager, checkpoint, reference reconciliation and collaboration services. Keep the same ProseMirror state/plugin ownership; mode changes themselves do not dispatch a transaction. Do not mount a competing editable DTP surface.
- Scope mismatch is real: one volume-wide projection cannot transparently replace several study histories or Yjs fragments. UWS-07 must establish a read-only/paginated projection of the canonical study owners or prove a compatible shared topology, including cross-study selection and undo. Do not silently flatten or detach a collaborative document.

## Prototype

`src/workspace/documentSession.ts` adds a runtime-only, dependency-injected port for the existing editor owner. It binds a lease to tab + manuscript identity and generation, allows one attached owner, exposes its exact immutable EditorState, delegates transactions only for the current lease and expected state, and explicitly releases the lease. Manuscript and proofreading share the owner; publication is admitted only for document scope with local history in this prototype. Unsupported scope/collaboration returns a typed reason and preserves the previous mode. These guards are not authorization and do not replace capability/server checks.

This is deliberately not a React hook or a new persistent store. It contains no manuscript copies, revision writes, checkpoint, network call, or new history plugin. The adapter will be wired only once the real EditorView lifecycle and authorization are proven. Owner release must be wired to actual close/tab switch and editor destruction, including reopening the same manuscript. No production code currently imports the prototype. Existing session manager and DTP remain intact.

## Verification

Seven new tests in the normal npm test chain exercise actual ProseMirror EditorState, backward selection, undo/redo via the existing history plugin across presentation switches, OMI projection/block identity, competing owner rejection, stale transaction/tab rejection, volume scope and collaboration guards. The collaboration guard test is NOT a live Yjs synchronization/undo test. The scope test does not prove full-volume DTP editing parity.

## Integration gates

UWS-03 can introduce the compact header control without adding a row. Do not expose a live transition that has no compatible owner. UWS-04/06 need a mounted common authoring/proofing surface and real focus/selection tests; UWS-07 requires print/HTML projection integration and volume/collaboration topology proof. Validate actual DOM focus, marks/notes/atoms, node and cross-study selections, undo/redo across real mode switches, remote edits, tab closure/reopen, read-only assignments, large-document performance and mobile reader. Existing production behavior remains unchanged until those checks pass.
