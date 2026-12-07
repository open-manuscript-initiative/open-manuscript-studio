import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { applyNamedWorkspaceLayout, deleteNamedWorkspaceLayout, saveNamedWorkspaceLayout, defaultWorkspacePreferences, normalizeWorkspacePreferences, readWorkspacePreferences, saveWorkspacePreferences, type WorkspacePreferences, type WorkspaceViewPreferences } from '../workspace/preferences';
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
import { WorkspaceMenuNavigationContext } from '../workspace/workspaceMenuNavigationContext';
import { availableDirectWorkspaceRoutes, type DirectWorkspaceRoute } from '../workspace/unifiedMenu';
import { SharedStudySurfaceProvider } from '../workspace/sharedStudySurfaceContext';
import { publicationSurface } from '../workspace/publicationSurface';

interface AppLayoutProps {
  children: ReactNode;
  onOpenMenu: () => void;
  onOpenLegacyRoute?: (route: DirectWorkspaceRoute) => void;
  hasAssignment?: boolean;
  onHome: () => void;
  workflowContext?: ExternalWorkflowContext | null;
  activeTabId?: string;
  menuOpen?: boolean;
}

export function AppLayout({ children, onOpenMenu, onOpenLegacyRoute, hasAssignment = false, onHome, workflowContext, activeTabId, menuOpen = false }: AppLayoutProps) {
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
  const documentIdentity = useMemo(() => ({ accountId: user?.id, tabId: activeTabId ?? manuscriptId, manuscriptId }), [user?.id, activeTabId, manuscriptId]);
  const surface = publicationSurface({ hasUser: Boolean(user), hasOpenDocument,
    taskVisible: true, presentationDevice: mobilePresentation,
    viewportPreview: previewOnly, collaborativeOwner: collaborativeOwnerActive });
  // The legacy drawer also offers the desktop layout preview at narrow widths.
  // Its document eligibility is independent of the full-screen selector.
  const probeLocalDocument = Boolean(user && hasOpenDocument && !mobilePresentation && !collaborativeOwnerActive);
  const gate = usePublicationWorkspaceGate(probeLocalDocument ? scopeKey : null, manuscriptId);
  const localPublicationAvailable = surface === 'reader' || (probeLocalDocument && gate);
  const publicationAvailable = surface !== null && localPublicationAvailable && isWorkflowTaskVisible(role.role, 'publication-editor');
  const [publicationKey, setPublicationKey] = useState<string | null>(null);
  const publicationActive = publicationAvailable && publicationKey === scopeKey && !menuOpen;
  // A mode request is scoped to the current account/tab/document and cannot
  // become active again after a tab switch, gate invalidation or resize.
  useEffect(() => { setPublicationKey(null); }, [scopeKey]);
  useEffect(() => { if (!publicationAvailable || menuOpen) setPublicationKey(null); }, [publicationAvailable, menuOpen]);
  const closePublication = () => setPublicationKey(null);
  const directRoutes = availableDirectWorkspaceRoutes({ role: role.role, hasUser: Boolean(user), hasAssignment });
  const menuNavigation = publicationActive && onOpenLegacyRoute ? {
    routes: directRoutes,
    open: (route: DirectWorkspaceRoute) => {
      if (!directRoutes.includes(route) || !publicationActive || menuOpen) return false;
      closePublication();
      onOpenLegacyRoute(route);
      return true;
    },
  } : null;
  const researchAvailable = Boolean(user && isWorkflowTaskVisible(role.role, 'modules'));
  const preferenceUserId = user?.id;
  const storedPreferences = useMemo(() => preferenceUserId ? readWorkspacePreferences(preferenceUserId) : defaultWorkspacePreferences(), [preferenceUserId]);
  const [localPreferences, setLocalPreferences] = useState<{ userId: string; value: WorkspacePreferences } | null>(null);
  const preferences = localPreferences && localPreferences.userId === preferenceUserId ? localPreferences.value : storedPreferences;
  const updateView = (mode: 'manuscript' | 'proofreading', patch: Partial<WorkspaceViewPreferences>) => {
    if (!preferenceUserId) return;
    const next = normalizeWorkspacePreferences({ ...preferences, modes: {
      ...preferences.modes, [mode]: { ...preferences.modes[mode], ...patch },
    } });
    saveWorkspacePreferences(preferenceUserId, next);
    setLocalPreferences({ userId: preferenceUserId, value: next });
  };
  const resetView = (mode: 'manuscript' | 'proofreading') => updateView(mode, defaultWorkspacePreferences().modes[mode]);
  const persistLayoutChange = (next: WorkspacePreferences | null): boolean => {
    if (!preferenceUserId || !next || !saveWorkspacePreferences(preferenceUserId, next)) return false;
    setLocalPreferences({ userId: preferenceUserId, value: next });
    return true;
  };
  const selectedResearchModule = preferences.modes.manuscript.selectedResearchModuleId;
  return (
    <AuthoringWorkspaceContext.Provider value={{ outlineOpen, setOutlineOpen, researchOpen, setResearchOpen, researchAvailable,
      documentScopeKey: scopeKey, documentIdentity, localPublicationAvailable,
      sharedLayoutVisible: Boolean(user && hasOpenDocument && !mobilePresentation && !previewOnly && isWorkflowTaskVisible(role.role, 'publication-editor')),
      publicationActive, publicationAvailable, publicationReader: surface === 'reader', closePublication,
      openPublication: () => { if (publicationAvailable && !menuOpen) setPublicationKey(scopeKey); },
      proofreadingHistoryAvailable: Boolean(user && isWorkflowTaskVisible(role.role, 'history')),
      proofreadingValidationAvailable: Boolean(user && isWorkflowTaskVisible(role.role, 'validation')),
      preferences, updateView, resetView, preferenceUserId,
      saveLayout: (mode, name) => persistLayoutChange(saveNamedWorkspaceLayout(preferences, mode, name)),
      applyLayout: (mode, name) => persistLayoutChange(applyNamedWorkspaceLayout(preferences, mode, name)),
      deleteLayout: (mode, name) => persistLayoutChange(deleteNamedWorkspaceLayout(preferences, mode, name)),
      selectedResearchModule, selectResearchModule: id => updateView('manuscript', { selectedResearchModuleId: id }) }}>
    <WorkspaceMenuNavigationContext.Provider value={menuNavigation}>
    <div className="app-layout">
      <CrossSectionClipboardController />
      <Header onOpenMenu={() => { closePublication(); onOpenMenu(); }} onHome={() => { closePublication(); onHome(); }} />
      <main className="app-layout-main"><SharedStudySurfaceProvider identity={documentIdentity}>{children}</SharedStudySurfaceProvider></main>
      <Footer />
    </div>
    </WorkspaceMenuNavigationContext.Provider>
    </AuthoringWorkspaceContext.Provider>
  );
}
