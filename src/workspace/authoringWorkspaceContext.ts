import { createContext, useContext, type Dispatch, type SetStateAction } from 'react';

interface AuthoringWorkspaceState {
  outlineOpen: boolean;
  setOutlineOpen: Dispatch<SetStateAction<boolean>>;
  researchOpen: boolean;
  setResearchOpen: Dispatch<SetStateAction<boolean>>;
  researchAvailable: boolean;
  publicationActive: boolean;
  publicationAvailable: boolean;
  openPublication: () => void;
  closePublication: () => void;
  proofreadingHistoryAvailable: boolean;
  proofreadingValidationAvailable: boolean;
  selectedResearchModule: string | null;
  selectResearchModule: (id: string) => void;
}
export const AuthoringWorkspaceContext = createContext<AuthoringWorkspaceState | null>(null);

export function useAuthoringWorkspace(): AuthoringWorkspaceState {
  const value = useContext(AuthoringWorkspaceContext);
  if (!value) throw new Error('Authoring workspace must be mounted inside AppLayout');
  return value;
}
