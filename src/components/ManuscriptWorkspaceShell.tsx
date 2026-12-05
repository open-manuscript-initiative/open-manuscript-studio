import type { CSSProperties, ReactNode } from 'react';
import { WorkspaceLayoutControls } from './WorkspaceLayoutControls';
import { WorkspaceDockSettings } from './WorkspaceDockSettings';
import { useStudioStore } from '../app/useStudioStore';
import { useAuthoringWorkspace } from '../workspace/authoringWorkspaceContext';
import { workspaceRegions } from '../workspace/regions';
import { DesktopDocumentOutline } from './DesktopDocumentOutline';
import { ProofingPanel } from './ProofingPanel';
import { ResearchDock } from './ResearchDock';
import { IntegratedPublicationWorkspace } from './IntegratedPublicationWorkspace';
import { PublicationReaderWorkspace } from './PublicationReaderWorkspace';
import { useAuthoringViewSuspended } from '../editor/publicationEditorActivity';
import '../styles/manuscript-workspace.css';
import { SharedStudySurfaceProvider } from '../workspace/sharedStudySurfaceContext';

/** One stable canvas with explicit side-panel ownership. Conditional panels
 * never change the canvas position in the React child tree. Keep the existing
 * document session, formatting targets and editor lifecycle untouched. */
export function ManuscriptWorkspaceShell({ children, menuOpen = false }: { children: ReactNode; menuOpen?: boolean }) {
  const { documentScopeKey, documentIdentity } = useAuthoringWorkspace();
  return <SharedStudySurfaceProvider key={documentScopeKey} identity={documentIdentity}>
    <ManuscriptWorkspaceContents menuOpen={menuOpen}>{children}</ManuscriptWorkspaceContents>
  </SharedStudySurfaceProvider>;
}

function ManuscriptWorkspaceContents({ children, menuOpen }: { children: ReactNode; menuOpen: boolean }) {
  const { outlineOpen, setOutlineOpen, researchOpen, setResearchOpen, researchAvailable,
    selectedResearchModule, selectResearchModule, proofreadingHistoryAvailable, proofreadingValidationAvailable,
    publicationActive, publicationReader, closePublication, preferences, updateView, resetView, preferenceUserId, saveLayout, applyLayout, deleteLayout } = useAuthoringWorkspace();
  const manuscriptId = useStudioStore(state => state.manuscript.id);
  const authoringSuspended = useAuthoringViewSuspended();
  const proofingPanelOpen = useStudioStore(state => state.proofingPanelOpen);
  const closeProofingPanel = useStudioStore(state => state.closeProofingPanel);
  const mode = proofingPanelOpen ? 'proofreading' : 'manuscript';
  const view = preferences.modes[mode];
  const dockSettings = <WorkspaceDockSettings width={view.dockWidth} side={view.dockSide}
    onWidth={dockWidth => updateView(mode, { dockWidth })} onSide={dockSide => updateView(mode, { dockSide })}
    key={JSON.stringify([preferenceUserId, mode])} onReset={() => resetView(mode)}>
    <WorkspaceLayoutControls mode={mode} view={view} layouts={preferences.layouts}
      historyAvailable={proofreadingHistoryAvailable} validationAvailable={proofreadingValidationAvailable}
      onUpdate={patch => updateView(mode, patch)} onSave={name => saveLayout(mode, name)}
      onApply={name => applyLayout(mode, name)} onDelete={name => deleteLayout(mode, name)} />
  </WorkspaceDockSettings>;
  const showResearch = researchAvailable && researchOpen && !proofingPanelOpen && !menuOpen && !authoringSuspended && !publicationActive;
  return (
    <>
    <div hidden={publicationActive} inert={publicationActive || undefined} className={`focus-workspace omi-authoring-workspace${outlineOpen ? ' focus-workspace--outline' : ''}${proofingPanelOpen ? ' focus-workspace--proofing' : ''}${showResearch ? ' focus-workspace--research' : ''}`}
      data-studio-workspace-region={workspaceRegions.shell} data-studio-workspace-mode={mode}
      data-authoring-dock-side={view.dockSide} style={{ '--omi-authoring-dock-width': view.dockWidth + 'px' } as CSSProperties}>
      {children}
      {!publicationActive && outlineOpen ? <DesktopDocumentOutline onClose={() => setOutlineOpen(false)} /> : null}
      {!publicationActive && proofingPanelOpen ? <ProofingPanel onClose={closeProofingPanel} key={manuscriptId}
        dockSettings={dockSettings} selectedTool={preferences.modes.proofreading.proofreadingTool}
        onSelectTool={proofreadingTool => updateView('proofreading', { proofreadingTool })}
        workspace={{ history: proofreadingHistoryAvailable && !menuOpen && !authoringSuspended,
          validation: proofreadingValidationAvailable && !menuOpen && !authoringSuspended,
          panelOrder: view.panelOrder, visiblePanels: view.visiblePanels }} /> : null}
      {showResearch ? <ResearchDock selectedModuleId={selectedResearchModule}
        onSelectModule={selectResearchModule} onClose={() => setResearchOpen(false)}
        dockSettings={dockSettings} moduleOrder={view.researchModuleOrder}
        hiddenModuleIds={view.hiddenResearchModuleIds}
        onHiddenModuleIdsChange={hiddenResearchModuleIds => updateView('manuscript', { hiddenResearchModuleIds })}
        onModuleOrderChange={researchModuleOrder => updateView('manuscript', { researchModuleOrder })} /> : null}
    </div>
    {publicationActive && !menuOpen ? publicationReader
      ? <PublicationReaderWorkspace key={manuscriptId} />
      : <IntegratedPublicationWorkspace key={manuscriptId} onExit={closePublication} /> : null}
    </>
  );
}
