import { useEffect, useSyncExternalStore } from 'react';
import { useStudioStore } from './useStudioStore';
import { addDraftContributor, createContributorDraft, editDraftContribution, editDraftContributor,
  moveDraftContributor, removeDraftContributor, type ContributorDraft, type ContributionDraftInput } from '../model/contributorDraft';
import type { ContributorEditInput } from '../model/identity';

// Shared by all views of the same author list. Navigating between panels does not discard edits.
const drafts = new Map<string, ContributorDraft>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
let unloadGuardInstalled = false;
function installUnloadGuard() {
  if (unloadGuardInstalled || typeof window === 'undefined') return;
  unloadGuardInstalled = true;
  window.addEventListener('beforeunload', event => {
    if (!drafts.size) return;
    event.preventDefault(); event.returnValue = '';
  });
}
export function useContributorDraft(manuscriptId: string, targetId: string) {
  const key = JSON.stringify([manuscriptId, targetId]);
  const draft = useSyncExternalStore(subscribe, () => drafts.get(key), () => undefined);
  useEffect(installUnloadGuard, []);
  const current = () => {
    const source = useStudioStore.getState().manuscript;
    if (source.id !== manuscriptId) throw new Error('The active manuscript changed.');
    return drafts.get(key) ?? createContributorDraft(source, targetId);
  };
  const change = (action: (previous: ContributorDraft) => ContributorDraft) => {
    drafts.set(key, action(current())); notify();
  };
  return {
    draft, dirty: !!draft,
    updateContributor: (id: string, input: ContributorEditInput) => change(previous => editDraftContributor(previous,id,input)),
    updateContribution: (id: string, input: ContributionDraftInput) => change(previous => editDraftContribution(previous,id,input)),
    removeContributor: (id: string) => change(previous => removeDraftContributor(previous,id)),
    moveContributor: (id: string, direction: 'up' | 'down') => change(previous => moveDraftContributor(previous,id,direction)),
    addContributor: () => {
      const result = addDraftContributor(current()); drafts.set(key, result.draft); notify(); return result.agentId;
    },
    save: () => {
      const pending = drafts.get(key);
      if (!pending) return;
      useStudioStore.getState().saveContributorDraft(pending);
      drafts.delete(key); notify();
    },
    reset: () => { drafts.delete(key); notify(); },
  };
}
