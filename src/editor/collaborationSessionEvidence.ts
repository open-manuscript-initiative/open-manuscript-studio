import type * as Y from 'yjs';
import type { CollaborationAcceptanceContext } from './collaborationAcceptance';
import type { CollaborationAccess } from '../services/collaborationApi';

type Evidence = Omit<CollaborationAcceptanceContext, 'manuscript' | 'pendingChangeSet'>;
export interface CollaborationLiveIdentity {
  accountId: string;
  tabId: string;
  manuscriptId: string;
}
export interface CollaborationLiveSession extends CollaborationLiveIdentity {
  document: Y.Doc;
  synchronized: boolean;
  authenticated: boolean;
  role: CollaborationAccess['members'][number]['role'];
  expiresAt: number;
}

/** Runtime evidence only, not a server authorization grant. Acceptance is
 * conservatively owner/editor-only until a dedicated action policy exists. */
export function readCollaborationAcceptanceEvidence(session: CollaborationLiveSession,
  current: CollaborationLiveIdentity, now = Date.now()): Evidence | null {
  if (!session.accountId || !session.tabId || !session.manuscriptId
    || session.accountId !== current.accountId || session.tabId !== current.tabId
    || session.manuscriptId !== current.manuscriptId || !session.synchronized || !session.authenticated
    || !Number.isFinite(session.expiresAt) || session.expiresAt <= now
    || (session.role !== 'OWNER' && session.role !== 'EDITOR')) return null;
  return { accountId: session.accountId, tabId: session.tabId, document: session.document,
    synchronized: true, mayAccept: true };
}
