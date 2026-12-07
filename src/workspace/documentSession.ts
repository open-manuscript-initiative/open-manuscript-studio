import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { WorkspaceId } from './registry';

/** Identity of the existing tab/session, not a second document store.
 * Include the tab ID: reopening the same manuscript must invalidate a lease. */
export interface WorkspaceDocumentIdentity {
  readonly accountId?: string;
  readonly tabId: string;
  readonly manuscriptId: string;
}
export type WorkspaceEditorScope = { readonly kind: 'document' }
  | { readonly kind: 'study'; readonly rootSectionId: string };

/** Adapter to the existing owner of ProseMirror state and transaction dispatch.
 * A collaboration adapter owns its Yjs undo manager and remote transactions.
 * This boundary never serializes or copies editor state or creates history. */
export interface WorkspaceEditorPort {
  readonly identity: WorkspaceDocumentIdentity;
  readonly scope: WorkspaceEditorScope;
  readonly historyOwner: 'prosemirror' | 'collaboration';
  readState(): EditorState;
  dispatch(transaction: Transaction): void;
}
export interface WorkspaceSessionLease {
  readonly identity: WorkspaceDocumentIdentity;
  readonly generation: number;
}
export type WorkspaceTransitionResult = 'changed' | 'unchanged' | 'stale-session'
  | 'incompatible-scope' | 'collaboration-publication-unverified';

function sameIdentity(a: WorkspaceDocumentIdentity | null, b: WorkspaceDocumentIdentity): boolean {
  return a !== null && a.accountId === b.accountId && a.tabId === b.tabId && a.manuscriptId === b.manuscriptId;
}

/** Runtime-only ownership prototype. The document session manager remains the
 * authority for tabs, persistence, pending changes and checkpointing. The
 * caller must release the lease on close/tab switch and on editor destruction.
 * readIdentity is supplied by the existing active-session owner, not storage.
 * This is not a permission check; existing capability checks still apply. */
export function createWorkspaceDocumentSession(readIdentity: () => WorkspaceDocumentIdentity | null) {
  let generation = 0;
  let active: { lease: WorkspaceSessionLease; port: WorkspaceEditorPort; mode: WorkspaceId } | undefined;

  const owned = (lease: WorkspaceSessionLease) =>
    active?.lease === lease && sameIdentity(readIdentity(), lease.identity) ? active : undefined;

  return {
    /** Fail closed instead of silently replacing an editor/history owner.
     * The old owner must be explicitly released before a new one is attached. */
    attach(port: WorkspaceEditorPort, mode: WorkspaceId = 'manuscript'): WorkspaceSessionLease | null {
      if (active || !sameIdentity(readIdentity(), port.identity)) return null;
      if (mode === 'publication' && (port.scope.kind !== 'document' || port.historyOwner === 'collaboration')) return null;
      const identity = Object.freeze({ ...port.identity });
      const lease = Object.freeze({ identity, generation: ++generation });
      active = { lease, port, mode };
      return lease;
    },
    read(lease: WorkspaceSessionLease) {
      const current = owned(lease);
      if (!current) return null;
      return { mode: current.mode, state: current.port.readState(), historyOwner: current.port.historyOwner };
    },
    /** Change presentation only. The exact existing EditorState and plugin
     * histories survive. A study-scoped owner cannot masquerade as the full
     * volume DTP editor, and collaborative publication requires a future
     * verified projection adapter rather than a second editing authority.
     * An explicit study projection is restricted to that exact study root. */
    switchWorkspace(lease: WorkspaceSessionLease, target: WorkspaceId, projectionScope?: WorkspaceEditorScope): WorkspaceTransitionResult {
      const current = owned(lease);
      if (!current) return 'stale-session';
      if (target === 'publication') {
        if (current.port.historyOwner === 'collaboration') return 'collaboration-publication-unverified';
        if (current.port.scope.kind !== 'document'
          && (projectionScope?.kind !== 'study' || projectionScope.rootSectionId !== current.port.scope.rootSectionId)) return 'incompatible-scope';
      }
      if (target === current.mode) return 'unchanged';
      current.mode = target;
      return 'changed';
    },
    /** Delegate to the same owner. Reject stale asynchronous actions and old
     * transactions even if another tab has identical text. A state identity
     * check also catches selection-only changes, not just changed documents. */
    dispatch(lease: WorkspaceSessionLease, expectedState: EditorState, transaction: Transaction): boolean {
      const current = owned(lease);
      if (!current || current.port.readState() !== expectedState
        || !transaction.before.eq(expectedState.doc)) return false;
      current.port.dispatch(transaction);
      return true;
    },
    release(lease: WorkspaceSessionLease): boolean {
      if (active?.lease !== lease) return false;
      active = undefined;
      return true;
    },
  };
}
