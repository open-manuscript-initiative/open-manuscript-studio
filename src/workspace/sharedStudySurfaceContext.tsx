import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { attachVolumeSelectionPreview } from '../editor/volumeSelectionPreview';
import { useStudioStore } from '../app/useStudioStore';
import { useStore } from 'zustand';
import { createSharedStudySurface, type SharedStudySurface } from './sharedStudySurface';
import type { WorkspaceDocumentIdentity } from './documentSession';

export const SharedStudySurfaceContext = createContext<SharedStudySurface | null>(null);
const empty = createSharedStudySurface({ tabId: '', manuscriptId: '' });
export function SharedStudySurfaceProvider({ identity, children }: { identity: WorkspaceDocumentIdentity; children: ReactNode }) {
  const [surface] = useState(() => createSharedStudySurface(identity));
  const { tabId, manuscriptId } = identity;
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem('omi.experimental.volumeSelection') !== 'true') return;
    } catch { return; }
    return attachVolumeSelectionPreview(surface, { tabId, manuscriptId }, () => useStudioStore.getState().manuscript, document);
  }, [surface, tabId, manuscriptId]);
  return <SharedStudySurfaceContext.Provider value={surface}>{children}</SharedStudySurfaceContext.Provider>;
}
export function useSharedStudySurface() { return useContext(SharedStudySurfaceContext); }
export function useSharedStudySurfaceState() {
  const surface = useSharedStudySurface();
  return useStore((surface ?? empty).store);
}
