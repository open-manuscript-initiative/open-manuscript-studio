import { createContext, useContext, type Dispatch, type SetStateAction } from 'react';
import type { AuthoringWorkspaceMode, WorkspacePreferences, WorkspaceViewPreferences } from './preferences';

interface AuthoringWorkspaceState {
  documentScopeKey: string;
  documentIdentity: { tabId: string; manuscriptId: string };
  outlineOpen: boolean;
  setOutlineOpen: Dispatch<SetStateAction<boolean>>;
  researchOpen: boolean;
  setResearchOpen: Dispatch<SetStateAction<boolean>>;
  researchAvailable: boolean;
  publicationActive: boolean;
  publicationAvailable: boolean;
  sharedLayoutVisible: boolean;
  localPublicationAvailable: boolean;
  publicationReader: boolean;
  openPublication: () => void;
  closePublication: () => void;
  proofreadingHistoryAvailable: boolean;
  proofreadingValidationAvailable: boolean;
  selectedResearchModule: string | null;
  selectResearchModule: (id: string) => void;
  preferences: WorkspacePreferences;
  updateView: (mode: 'manuscript' | 'proofreading', patch: Partial<WorkspaceViewPreferences>) => void;
  resetView: (mode: AuthoringWorkspaceMode) => void;
  preferenceUserId: string | undefined;
  saveLayout: (mode: AuthoringWorkspaceMode, name: string) => boolean;
  applyLayout: (mode: AuthoringWorkspaceMode, name: string) => boolean;
  deleteLayout: (mode: AuthoringWorkspaceMode, name: string) => boolean;
}
export const AuthoringWorkspaceContext = createContext<AuthoringWorkspaceState | null>(null);

export function useAuthoringWorkspace(): AuthoringWorkspaceState {
  const value = useContext(AuthoringWorkspaceContext);
  if (!value) throw new Error('Authoring workspace must be mounted inside AppLayout');
  return value;
}
