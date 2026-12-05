import type { ReactNode } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { useAuthoringWorkspace } from '../workspace/authoringWorkspaceContext';
import { workspaceRegions } from '../workspace/regions';
import { DesktopDocumentOutline } from './DesktopDocumentOutline';
import { ProofingPanel } from './ProofingPanel';
import { ResearchDock } from './ResearchDock';
import { useAuthoringViewSuspended } from '../editor/publicationEditorActivity';
import '../styles/manuscript-workspace.css';

/** One stable canvas with explicit side-panel ownership. Conditional panels
 * never change the canvas position in the React child tree. Keep the existing
 * document session, formatting targets and editor lifecycle untouched. */
export function ManuscriptWorkspaceShell({ children, menuOpen = false }: { children: ReactNode; menuOpen?: boolean }) {
  const { outlineOpen, setOutlineOpen, researchOpen, setResearchOpen, researchAvailable,
    selectedResearchModule, selectResearchModule, proofreadingHistoryAvailable, proofreadingValidationAvailable } = useAuthoringWorkspace();
  const manuscriptId = useStudioStore(state => state.manuscript.id);
  const authoringSuspended = useAuthoringViewSuspended();
  const proofingPanelOpen = useStudioStore(state => state.proofingPanelOpen);
  const closeProofingPanel = useStudioStore(state => state.closeProofingPanel);
  const mode = proofingPanelOpen ? 'proofreading' : 'manuscript';
  const showResearch = researchAvailable && researchOpen && !proofingPanelOpen && !menuOpen && !authoringSuspended;
  return (
    <div className={`focus-workspace omi-authoring-workspace${outlineOpen ? ' focus-workspace--outline' : ''}${proofingPanelOpen ? ' focus-workspace--proofing' : ''}${showResearch ? ' focus-workspace--research' : ''}`}
      data-studio-workspace-region={workspaceRegions.shell} data-studio-workspace-mode={mode}>
      {children}
      {outlineOpen ? <DesktopDocumentOutline onClose={() => setOutlineOpen(false)} /> : null}
      {proofingPanelOpen ? <ProofingPanel onClose={closeProofingPanel} key={manuscriptId}
        workspace={{ history: proofreadingHistoryAvailable && !menuOpen && !authoringSuspended,
          validation: proofreadingValidationAvailable && !menuOpen && !authoringSuspended }} /> : null}
      {showResearch ? <ResearchDock selectedModuleId={selectedResearchModule}
        onSelectModule={selectResearchModule} onClose={() => setResearchOpen(false)} /> : null}
    </div>
  );
}
