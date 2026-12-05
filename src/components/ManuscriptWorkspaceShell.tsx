import type { ReactNode } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { useAuthoringWorkspace } from '../workspace/authoringWorkspaceContext';
import { workspaceRegions } from '../workspace/regions';
import { DesktopDocumentOutline } from './DesktopDocumentOutline';
import { ProofingPanel } from './ProofingPanel';
import '../styles/manuscript-workspace.css';

/** One stable canvas with explicit side-panel ownership. Conditional panels
 * never change the canvas position in the React child tree. Keep the existing
 * document session, formatting targets and editor lifecycle untouched. */
export function ManuscriptWorkspaceShell({ children }: { children: ReactNode }) {
  const { outlineOpen, setOutlineOpen } = useAuthoringWorkspace();
  const proofingPanelOpen = useStudioStore(state => state.proofingPanelOpen);
  const closeProofingPanel = useStudioStore(state => state.closeProofingPanel);
  const mode = proofingPanelOpen ? 'proofreading' : 'manuscript';
  return (
    <div className={`focus-workspace omi-authoring-workspace${outlineOpen ? ' focus-workspace--outline' : ''}${proofingPanelOpen ? ' focus-workspace--proofing' : ''}`}
      data-studio-workspace-region={workspaceRegions.shell} data-studio-workspace-mode={mode}>
      {children}
      {outlineOpen ? <DesktopDocumentOutline onClose={() => setOutlineOpen(false)} /> : null}
      {proofingPanelOpen ? <ProofingPanel onClose={closeProofingPanel} /> : null}
    </div>
  );
}
