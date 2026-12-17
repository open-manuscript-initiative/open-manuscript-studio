import { getStudioPlatform } from '../mobile/platform/platform';
import { readLocalManuscriptBytes } from './localManuscriptImport';
import { createWindowsDocumentReceiver } from './windowsDocumentReceiver';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import type { OmiManuscript } from '../types/omi';

const connect = createWindowsDocumentReceiver<OmiManuscript>({
  read: async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    return new Uint8Array(await invoke<ArrayBuffer>('take_windows_opened_document'));
  },
  parse: async (bytes, admit) => (await readLocalManuscriptBytes(bytes, admit)).manuscript,
  isCurrentOwner: id => getCurrentUser(useAuthStore.getState())?.id === id,
});

export function connectWindowsDocumentOpening(ownerId: string, admit: (manuscript: OmiManuscript) => void, open: (manuscript: OmiManuscript) => void,
  error: (error: unknown) => void): () => void {
  if (getStudioPlatform() !== 'desktop' || !/Windows/i.test(navigator.userAgent)) return () => {};
  return connect(ownerId, admit, open, error);
}
