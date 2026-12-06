import type * as Y from 'yjs';
import { readCollaborationAcceptanceEvidence, type CollaborationLiveIdentity, type CollaborationLiveSession } from '../editor/collaborationSessionEvidence';

export type CollaborativePublicationDomain =
  | 'text' | 'table-cell' | 'style-property' | 'frame-property'
  | 'page-topology' | 'layout' | 'output';

export type CollaborativePublicationAuthority =
  | 'existing-text-owner' | 'future-granular-owner'
  | 'future-coordinated-owner' | 'derived-read-only' | 'revision-bound-output';

/** Architecture contract, not an enabled editing surface or permission grant. */
export function collaborativePublicationAuthority(domain: CollaborativePublicationDomain): CollaborativePublicationAuthority {
  switch (domain) {
    case 'text': return 'existing-text-owner';
    case 'table-cell':
    case 'style-property':
    case 'frame-property': return 'future-granular-owner';
    case 'page-topology': return 'future-coordinated-owner';
    case 'layout': return 'derived-read-only';
    case 'output': return 'revision-bound-output';
  }
}

export interface CollaborativePublicationBinding {
  readonly identity: Readonly<CollaborationLiveIdentity>;
  readonly document: Y.Doc;
  readonly generation: number;
}

/** Runtime lease prototype. It never creates a document, enables DTP, or
 * writes Yjs. The existing authoring session remains the sole text owner. */
export function createCollaborativePublicationRegistry(
  readIdentity: () => CollaborationLiveIdentity | null,
  readSession: () => CollaborationLiveSession | null,
  now: () => number = Date.now,
) {
  let active: CollaborativePublicationBinding | null = null;
  let generation = 0;
  const evidence = () => {
    const identity = readIdentity();
    const session = readSession();
    if (!identity || !session) return null;
    const verified = readCollaborationAcceptanceEvidence(session, identity, now());
    return verified ? { ...verified, manuscriptId: identity.manuscriptId } : null;
  };
  return {
    attach(): CollaborativePublicationBinding | null {
      if (active) return null;
      const verified = evidence();
      if (!verified) return null;
      active = Object.freeze({
        identity: Object.freeze({ accountId: verified.accountId, tabId: verified.tabId,
          manuscriptId: verified.manuscriptId }),
        document: verified.document, generation: ++generation,
      });
      return active;
    },
    isCurrent(binding: CollaborativePublicationBinding): boolean {
      if (active !== binding) return false;
      const verified = evidence();
      return Boolean(verified && verified.document === binding.document
        && verified.accountId === binding.identity.accountId && verified.tabId === binding.identity.tabId
        && verified.manuscriptId === binding.identity.manuscriptId);
    },
    release(binding: CollaborativePublicationBinding): boolean {
      if (active !== binding) return false;
      active = null;
      return true;
    },
  };
}
