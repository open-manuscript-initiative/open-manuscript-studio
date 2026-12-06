import { create } from 'zustand';

// Runtime view activity only: never document metadata or an editing lock.
const useActivity = create<{ owners: ReadonlySet<symbol> }>(() => ({ owners: new Set() }));

export function registerPublicationEditor(): () => void {
  const owner = Symbol('publication-editor');
  useActivity.setState(state => ({ owners: new Set([...state.owners, owner]) }));
  return () => useActivity.setState(state => {
    if (!state.owners.has(owner)) return state;
    const owners = new Set(state.owners);
    owners.delete(owner);
    return { owners };
  });
}

export function useAuthoringViewSuspended(): boolean {
  return useActivity(state => state.owners.size > 0);
}

// A reader has no competing transaction owner. Disable local input without
// freezing external reconciliation or replaying content when the reader closes.
const useReaderActivity = create<{ owners: ReadonlySet<symbol> }>(() => ({ owners: new Set() }));
export function registerPublicationReader(): () => void {
  const owner = Symbol('publication-reader');
  useReaderActivity.setState(state => ({ owners: new Set([...state.owners, owner]) }));
  return () => useReaderActivity.setState(state => {
    if (!state.owners.has(owner)) return state;
    const owners = new Set(state.owners);
    owners.delete(owner);
    return { owners };
  });
}
export function usePublicationReaderActive(): boolean {
  return useReaderActivity(state => state.owners.size > 0);
}


// A separate runtime signal for the existing collaborative authoring owner.
// It is not a permission grant and does not change Yjs synchronization.
const useCollaborativeActivity = create<{ owners: ReadonlySet<symbol> }>(() => ({ owners: new Set() }));
export function registerCollaborativeAuthoring(): () => void {
  const owner = Symbol('collaborative-authoring');
  useCollaborativeActivity.setState(state => ({ owners: new Set([...state.owners, owner]) }));
  return () => useCollaborativeActivity.setState(state => {
    if (!state.owners.has(owner)) return state;
    const owners = new Set(state.owners);
    owners.delete(owner);
    return { owners };
  });
}
export function useCollaborativeAuthoringActive(): boolean {
  return useCollaborativeActivity(state => state.owners.size > 0);
}


// Local command coordination only; server authorization remains independent.
const explicitAcceptanceOwners = new Map<string, Set<symbol>>();
const useExplicitAcceptanceActivity = create<{ revision: number }>(() => ({ revision: 0 }));
function notifyExplicitAcceptanceActivity(): void {
  useExplicitAcceptanceActivity.setState(state => ({ revision: state.revision + 1 }));
}

export function registerExplicitAcceptanceOwner(manuscriptId: string): () => void {
  const owner = Symbol('explicit-acceptance');
  const owners = explicitAcceptanceOwners.get(manuscriptId) ?? new Set<symbol>();
  owners.add(owner);
  explicitAcceptanceOwners.set(manuscriptId, owners);
  notifyExplicitAcceptanceActivity();
  return () => {
    const current = explicitAcceptanceOwners.get(manuscriptId);
    if (!current?.delete(owner)) return;
    if (!current.size) explicitAcceptanceOwners.delete(manuscriptId);
    notifyExplicitAcceptanceActivity();
  };
}

export function isExplicitAcceptanceMutationBlocked(manuscriptId: string): boolean {
  return Boolean(explicitAcceptanceOwners.get(manuscriptId)?.size);
}

export function useExplicitAcceptanceMutationBlocked(manuscriptId: string): boolean {
  return useExplicitAcceptanceActivity(() => isExplicitAcceptanceMutationBlocked(manuscriptId));
}
