import { useState, type ReactNode } from 'react';
import { AuthoringWorkspaceContext } from '../workspace/authoringWorkspaceContext';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { useStudioStore } from '../app/useStudioStore';
import { isWorkflowTaskVisible, resolveWorkflowRole, type ExternalWorkflowContext } from '../model/workflowRole';
import { CrossSectionClipboardController } from './CrossSectionClipboardController';
import { Footer } from './Footer';
import { Header } from './Header';

interface AppLayoutProps {
  children: ReactNode;
  onOpenMenu: () => void;
  onHome: () => void;
  workflowContext?: ExternalWorkflowContext | null;
}

export function AppLayout({ children, onOpenMenu, onHome, workflowContext }: AppLayoutProps) {
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [researchOpen, setResearchOpen] = useState(false);
  const user = useAuthStore(getCurrentUser);
  const manuscriptId = useStudioStore(state => state.manuscript.id);
  const role = resolveWorkflowRole(user?.preferences.workflowRole, workflowContext, manuscriptId);
  const researchAvailable = Boolean(user && isWorkflowTaskVisible(role.role, 'modules'));
  const [researchSelection, setResearchSelection] = useState<{ userId: string; id: string } | null>(null);
  const selectedResearchModule = researchSelection?.userId === user?.id ? researchSelection?.id ?? null : null;
  return (
    <AuthoringWorkspaceContext.Provider value={{ outlineOpen, setOutlineOpen, researchOpen, setResearchOpen, researchAvailable,
      proofreadingHistoryAvailable: Boolean(user && isWorkflowTaskVisible(role.role, 'history')),
      proofreadingValidationAvailable: Boolean(user && isWorkflowTaskVisible(role.role, 'validation')),
      selectedResearchModule, selectResearchModule: id => { if (user) setResearchSelection({ userId: user.id, id }); } }}>
    <div className="app-layout">
      <CrossSectionClipboardController />
      <Header onOpenMenu={onOpenMenu} onHome={onHome} />
      <main className="app-layout-main">{children}</main>
      <Footer />
    </div>
    </AuthoringWorkspaceContext.Provider>
  );
}
