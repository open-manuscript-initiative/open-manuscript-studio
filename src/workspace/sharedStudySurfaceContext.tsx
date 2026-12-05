import { createContext, useContext, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { createSharedStudySurface, type SharedStudySurface } from './sharedStudySurface';
import type { WorkspaceDocumentIdentity } from './documentSession';

export const SharedStudySurfaceContext = createContext<SharedStudySurface | null>(null);
const empty = createSharedStudySurface({ tabId: '', manuscriptId: '' });
export function SharedStudySurfaceProvider({ identity, children }: { identity: WorkspaceDocumentIdentity; children: ReactNode }) {
  const [surface] = useState(() => createSharedStudySurface(identity));
  return <SharedStudySurfaceContext.Provider value={surface}>{children}</SharedStudySurfaceContext.Provider>;
}
export function useSharedStudySurface() { return useContext(SharedStudySurfaceContext); }
export function useSharedStudySurfaceState() {
  const surface = useSharedStudySurface();
  return useStore((surface ?? empty).store);
}
