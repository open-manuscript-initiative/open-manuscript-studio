import type { EditorState, Transaction } from '@tiptap/pm/state';
import type * as Y from 'yjs';
import type { WorkspaceEditorPort } from './documentSession';
import type { CollaborativePublicationBinding, CollaborativePublicationDomain } from './collaborativePublicationContract';

/** The adapter must be supplied by the existing collaborative editor owner.
 * It must not be manufactured from a local DTP editor. */
export interface CollaborativePublicationTextOwner extends WorkspaceEditorPort {
  readonly historyOwner: 'collaboration';
  readonly document: Y.Doc;
}
export type CollaborativePublicationDispatchResult =
  | 'dispatched' | 'unsupported-domain' | 'stale-binding' | 'wrong-owner' | 'stale-state';

interface PreparedTextTransaction {
  readonly binding: CollaborativePublicationBinding;
  readonly owner: CollaborativePublicationTextOwner;
  readonly state: EditorState;
}

function matchesOwner(binding: CollaborativePublicationBinding, owner: CollaborativePublicationTextOwner): boolean {
  return owner.historyOwner === 'collaboration' && owner.document === binding.document
    && owner.identity.tabId === binding.identity.tabId
    && owner.identity.manuscriptId === binding.identity.manuscriptId;
}

/** Runtime-only command boundary. Preparation captures the exact existing
 * editor state; execution rechecks the live lease and owner identity.
 * No independent history, store or Yjs transaction is introduced here.
 * Only text is routed; the remaining domains need their own typed adapters. */
export function createCollaborativePublicationTransactions(
  isCurrent: (binding: CollaborativePublicationBinding) => boolean,
  readOwner: () => CollaborativePublicationTextOwner | null,
) {
  const prepared = new WeakSet<PreparedTextTransaction>();
  return {
    prepare(binding: CollaborativePublicationBinding): PreparedTextTransaction | null {
      if (!isCurrent(binding)) return null;
      const owner = readOwner();
      if (!owner || !matchesOwner(binding, owner)) return null;
      const command = Object.freeze({ binding, owner, state: owner.readState() });
      prepared.add(command);
      return command;
    },
    dispatch(command: PreparedTextTransaction, domain: CollaborativePublicationDomain,
      transaction: Transaction): CollaborativePublicationDispatchResult {
      if (domain !== 'text') return 'unsupported-domain';
      if (!prepared.delete(command) || !isCurrent(command.binding)) return 'stale-binding';
      const owner = readOwner();
      if (!owner || owner !== command.owner || !matchesOwner(command.binding, owner)) return 'wrong-owner';
      if (owner.readState() !== command.state || !transaction.before.eq(command.state.doc)) return 'stale-state';
      owner.dispatch(transaction);
      return 'dispatched';
    },
  };
}
