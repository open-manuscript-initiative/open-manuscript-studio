import { isExplicitAcceptanceMutationBlocked } from '../editor/publicationEditorActivity';
import { useStudioStore } from './useStudioStore';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { createTranslationCommands } from '../services/translationCommands';

// Composition adapter only: account lookup and Zustand stay outside use cases.
const commands = createTranslationCommands({
  update: (transform) => useStudioStore.setState((state) => {
    if (isExplicitAcceptanceMutationBlocked(state.manuscript.id)) throw new Error('Translation changes are locked in explicit acceptance mode.');
    return transform(state);
  }),
  checkpoint: () => {
    const state = useStudioStore.getState();
    if (isExplicitAcceptanceMutationBlocked(state.manuscript.id)) throw new Error('Translation changes are locked in explicit acceptance mode.');
    state.checkpoint('manual');
  },
  actorAgentId: () => getCurrentUser(useAuthStore.getState())?.agentId,
});

export const {
  addManuscriptTranslation, saveTranslationAlignment, synchronizeManuscriptTranslation,
  archiveTranslationAlignment, removeManuscriptTranslation,
} = commands;
