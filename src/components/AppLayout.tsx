import { useEffect, useState, type ReactNode } from 'react';
import { AuthoringWorkspaceContext } from '../workspace/authoringWorkspaceContext';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { useStudioStore } from '../app/useStudioStore';
import { isWorkflowTaskVisible, resolveWorkflowRole, type ExternalWorkflowContext } from '../model/workflowRole';
import { CrossSectionClipboardController } from './CrossSectionClipboardController';
import { Footer } from './Footer';
import { Header } from './Header';
import { usePublicationWorkspaceGate } from '../workspace/usePublicationWorkspaceGate';
import { usePublicationPreview } from './PublicationPreviewContext';
import { useMobilePublicationPresentation } from '../mobile/platform/publicationPresentation';
import { useCollaborativeAuthoringActive } from '../editor/publicationEditorActivity';

interface AppLayoutProps {
  children: ReactNode;
  onOpenMenu: () => void;
  onHome: () => void;
  workflowContext?: ExternalWorkflowContext | null;
  activeTabId?: string;
  menuOpen?: boolean;
}

export function AppLayout({ children, onOpenMenu, onHome, workflowContext, activeTabId, menuOpen = false }: AppLayoutProps) {
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [researchOpen, setResearchOpen] = useState(false);
  const user = useAuthStore(getCurrentUser);
  const manuscriptId = useStudioStore(state => state.manuscript.id);
  const role = resolveWorkflowRole(user?.preferences.workflowRole, workflowContext, manuscriptId);
  const hasOpenDocument = useStudioStore(state => state.hasOpenDocument);
  const previewOnly = usePublicationPreview();
  const mobilePresentation = useMobilePublicationPresentation();
  const collaborativeOwnerActive = useCollaborativeAuthoringActive();
  const scopeKey = JSON.stringify([user?.id ?? null, activeTabId ?? null, manuscriptId]);
  const mayOfferPublication = Boolean(user && hasOpenDocument && !previewOnly && !mobilePresentation
    && !collaborativeOwnerActive && isWorkflowTaskVisible(role.role, 'publication-editor'));
  const gate = usePublicationWorkspaceGate(mayOfferPublication ? scopeKey : null, manuscriptId);
  const publicationAvailable = mayOfferPublication && gate;
  const [publicationKey, setPublicationKey] = useState<string | null>(null);
  const publicationActive = publicationAvailable && publicationKey === scopeKey && !menuOpen;
  // A mode request is scoped to the current account/tab/document and cannot
  // become active again after a tab switch, gate invalidation or resize.
  useEffect(() => { setPublicationKey(null); }, [scopeKey]);
  useEffect(() => { if (!publicationAvailable || menuOpen) setPublicationKey(null); }, [publicationAvailable, menuOpen]);
  const closePublication = () => setPublicationKey(null);
  const researchAvailable = Boolean(user && isWorkflowTaskVisible(role.role, 'modules'));
  const [researchSelection, setResearchSelection] = useState<{ userId: string; id: string } | null>(null);
  const selectedResearchModule = researchSelection?.userId === user?.id ? researchSelection?.id ?? null : null;
  return (
    <AuthoringWorkspaceContext.Provider value={{ outlineOpen, setOutlineOpen, researchOpen, setResearchOpen, researchAvailable,
      publicationActive, publicationAvailable, closePublication,
      openPublication: () => { if (publicationAvailable && !menuOpen) setPublicationKey(scopeKey); },
      proofreadingHistoryAvailable: Boolean(user && isWorkflowTaskVisible(role.role, 'history')),
      proofreadingValidationAvailable: Boolean(user && isWorkflowTaskVisible(role.role, 'validation')),
      selectedResearchModule, selectResearchModule: id => { if (user) setResearchSelection({ userId: user.id, id }); } }}>
    <div className="app-layout">
      <CrossSectionClipboardController />
      <Header onOpenMenu={() => { closePublication(); onOpenMenu(); }} onHome={() => { closePublication(); onHome(); }} />
      <main className="app-layout-main">{children}</main>
      <Footer />
    </div>
    </AuthoringWorkspaceContext.Provider>
  );
}
