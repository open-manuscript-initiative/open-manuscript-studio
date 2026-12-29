import { createDocumentSessionManager, type DocumentWorkingSession } from '../services/documentSessionManager';
import { forgetManuscriptFilePath } from '../services/nativeManuscriptFile';
import { closeCurrentDocument } from './documentLifecycle';
import { useStudioStore } from './useStudioStore';
import { documentSessionEpoch, updateDesktopSessionPersistence, type PersistedDesktopSession } from './lastSessionPersistence';

/** Zustand is only the active-session compatibility adapter. */
export function createStudioDocumentSessions(restored: PersistedDesktopSession | null) {
  const epoch = documentSessionEpoch();
  const current = () => documentSessionEpoch() === epoch;
  return createDocumentSessionManager({
    read: useStudioStore.getState,
    subscribe: listener => useStudioStore.subscribe((next, prior) => { if (current()) listener(next, prior); }),
    restore: (session: DocumentWorkingSession) => { if (current()) useStudioStore.getState().resumeDocumentSession(session); },
    checkpoint: () => { if (current()) useStudioStore.getState().checkpoint('manual'); },
    closeCurrent: async () => { if (current()) await closeCurrentDocument(); },
    forget: id => { if (current()) forgetManuscriptFilePath(id); },
    newId: () => crypto.randomUUID(),
    persist: session => { if (current()) updateDesktopSessionPersistence(session); },
  }, restored);
}
