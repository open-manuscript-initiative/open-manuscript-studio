import { create } from 'zustand';
import { setAssetDatabase } from '../services/assetRepository';
import { invalidateDocumentScope, sessionStorageNames } from '../services/documentScope';
import { getStudioApiBaseUrl } from '../services/authApi';
import { clearCurrentManuscriptFilePath } from '../services/nativeManuscriptFile';
import { bindWorkspaceLogout, getCurrentUser, useAuthStore } from '../store/authStore';
import {
  cancelWorkspaceLogout, detachLastSessionPersistence,
  flushWorkspaceForLogout, initializeLastSessionPersistence,
} from './lastSessionPersistence';
import { resetStudioWorkspace } from './useStudioStore';

const RESTORE_BUDGET_MS = 1200;
export const useReadyWorkspace = create<{ userId: string | null }>(() => ({ userId: null }));

/** Install before mounting React. Only an authenticated identity can select
 * a recovery database. A profile edit or token refresh keeps the workspace. */
export function bindAccountWorkspace(): void {
  const server = getStudioApiBaseUrl();
  bindWorkspaceLogout(flushWorkspaceForLogout);
  setAssetDatabase(null);
  let generation = 0;
  let drained = Promise.resolve();
  let channel: BroadcastChannel | undefined;
  try { channel = new BroadcastChannel('omi:workspace:' + server); }
  catch { /* Single-window WebViews may not support cross-window messaging. */ }
  let fromPeer = false;
  if (channel) channel.onmessage = ({ data }) => {
    const current = getCurrentUser(useAuthStore.getState());
    if (!current) return;
    const signedOut = data?.signedOut === current.id;
    const switched = typeof data?.signedIn === 'string' && data.signedIn !== current.id;
    if (!signedOut && !switched) return;
    // The shared browser cookie has changed. A message can only lock this
    // window, never authenticate someone or select a workspace for it.
    fromPeer = true;
    try { useAuthStore.getState().resetAuthStore(); } finally { fromPeer = false; }
  };

  useAuthStore.subscribe((next, previous) => {
    const userId = getCurrentUser(next)?.id;
    const formerId = getCurrentUser(previous)?.id;
    if (userId === formerId) {
      if (userId && previous.logoutPhase && !next.logoutPhase) cancelWorkspaceLogout();
      return;
    }
    const current = ++generation;
    invalidateDocumentScope();
    setAssetDatabase(null);
    useReadyWorkspace.setState({ userId: null });
    if (formerId) {
      // Only a voluntary departure has already saved or explicitly
      // discarded the local changes. Forced account changes must lock now.
      drained = detachLastSessionPersistence(next.logoutPhase === 'pending');
      resetStudioWorkspace();
      clearCurrentManuscriptFilePath();
    }
    if (!fromPeer) channel?.postMessage(userId ? { signedIn: userId } : { signedOut: formerId });
    if (!userId) return;
    void drained.then(async () => {
      if (current !== generation) return;
      // Do not adopt work installed by a late callback on the login screen.
      resetStudioWorkspace();
      clearCurrentManuscriptFilePath();
      setAssetDatabase(sessionStorageNames({ server, userId }).assets);
      const restore = initializeLastSessionPersistence({ server, userId });
      // Keep native/PKP launch responsive even when opening IndexedDB stalls.
      await Promise.race([
        restore.catch(() => console.warn('Studio session restore failed.')),
        new Promise<void>(resolve => { window.setTimeout(resolve, RESTORE_BUDGET_MS); }),
      ]);
      if (current === generation) useReadyWorkspace.setState({ userId });
    });
  });
}
