import { getCatalogSurface } from '../i18n/catalogSurface';
import {
  BookOpen,
  CircleX,
  FileText,
  Fingerprint,
  FolderOpen,
  History as HistoryIcon,
  House,
  Inbox,
  LayoutTemplate,
  Library,
  LogOut,
  UserRound,
  Languages,
  Menu,
  Printer,
  Save,
  SaveAll,
  Settings2,
  ShieldCheck,
  StickyNote,
  Usb,
  UserPlus,
  Users,
  Wrench,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  clearDocumentClosedState,
} from '../app/documentCloseState';
import { closeCurrentDocument } from '../app/documentLifecycle';
import { flushNativeSaveRecoveryCheckpoint } from '../app/lastSessionPersistence';
import { useStudioStore } from '../app/useStudioStore';
import { HeaderFormattingButton } from './HeaderFormattingPanel';
import { translateCatalog, useTranslation } from '../i18n';
import { getLocalFileLabels, getDesktopAtomicCopyLabels, getMobileVerifiedCopyLabels, getNativeSaveCheckpointFailureLabel, type LocalFileLabels } from '../i18n/nativeStorageTranslations';
import { getCloudStorageCopy } from '../i18n/cloudStorageTranslations';
import { getPublicationProfileCopy } from '../i18n/publicationProfile';
import { getStudioMenuSupplementalCopy } from '../i18n/studioMenuSupplementalTranslations';
import { getHeaderSupplementalCopy } from '../i18n/headerSupplementalTranslations';
import { getWorkflowRoleCopy } from '../i18n/workflowRoleTranslations';
import { getWorkspaceMenuLabels } from '../i18n/workspaceMenuLabels';
import { legacyMenuCategories, workspaceMenuCategories, type LegacyMenuRoute, type WorkspaceMenuCategory } from '../workspace/registry';
import { isWorkflowTaskVisible, resolveWorkflowRole, type ExternalWorkflowContext, type WorkflowRole } from '../model/workflowRole';
import '../styles/workflow-role.css';
import { getStudioPlatform, type StudioPlatform } from '../mobile/platform/platform';
import {
  getDeviceStorageMode,
  subscribeDeviceStorageMode,
} from '../services/deviceStorageMode';
import { saveExportBlob } from '../services/exportFileDelivery';
import {
  clearCurrentManuscriptFilePath,
  getCurrentManuscriptFilePath,
  isAndroidDocumentUri,
  isNativeStudio,
  openLocalManuscript,
  openPortableManuscript,
  saveLocalManuscript,
  saveLocalManuscriptAs,
  savePortableManuscriptCopy,
  isDesktopAtomicCopyAvailable,
  saveAtomicNewManuscriptCopy,
  isMobileVerifiedCopyAvailable,
  saveMobileVerifiedManuscriptCopy,
} from '../services/nativeManuscriptFile';
import type { OjsAssignmentLaunchContext } from '../services/ojsAssignmentApi';
import { buildOmiContainer } from '../services/omiContainer';
import { readLocalManuscriptBytes } from '../services/localManuscriptImport';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { ResearchModuleSettings } from '../modules/ResearchModuleSettings';
import { AccountPanel } from './AccountPanel';
import { LanguageSwitcher } from './LanguageSwitcher';
import { AssetContainerPanel } from './AssetContainerPanel';
import { AuthorSignaturePanel } from './AuthorSignaturePanel';
import { CloudStorageSettings } from './CloudStorageSettings';
import { ContentLanguageSettings } from './ContentLanguageSettings';
import { CrossReferencePanel } from './CrossReferencePanel';
import { DocxImportPanel } from './DocxImportPanel';
import { OdtImportPanel } from './OdtImportPanel';
import { HistoryPanel } from './HistoryPanel';
import { KeywordEditor } from './KeywordEditor';
import { ManuscriptLanguageField } from './ManuscriptLanguageField';
import { EditorMemorySettings } from './EditorMemorySettings';
import { MenuAppearanceSettings } from './MenuAppearanceSettings';
import { NotesPanel } from './NotesPanel';
import { NativeEditorialWorkflowPanel } from './NativeEditorialWorkflowPanel';
import { NewDocumentActions } from './NewDocumentActions';
import { OjsAssignmentPanel } from './OjsAssignmentPanel';
import { PropertiesPanel } from './PropertiesPanel';
import { PublicationProfilePanel } from './PublicationProfilePanel';
import { PublicationWorkspaceEntry as PublicationStyleEditor } from './PublicationWorkspaceEntry';
import { ProfileSavedDocumentsSection } from './ProfileSavedDocumentsSection';
import { ReferencesPanel } from './ReferencesPanel';
import { SectionNumberingControl } from './SectionNumberingControl';
import { ScholarlyMetadataPanel } from './ScholarlyMetadataPanel';
import { SectionStructurePanel } from './SectionStructurePanel';
import { TranslationPanel } from './TranslationPanel';
import { ValidationPanel } from './ValidationPanel';

type StudioMenuView =
  | 'validation'
  | 'translations'
  | 'document'
  | 'manuscript'
  | 'notes'
  | 'references'
  | 'contributors'
  | 'editorial-workflow'
  | 'assignments'
  | 'publication-editor'
  | 'publication'
  | 'signatures'
  | 'history'
  | 'tools'
  | 'settings'
  | 'account'
  | 'interface-language';

interface StudioMenuProps {
  initialView?: StudioMenuView;
  directOpen?: boolean;
  workflowContext?: ExternalWorkflowContext | null;
  open: boolean;
  onClose: () => void;
  ojsAssignment?: {
    actorMode: 'editor' | 'author';
    context: OjsAssignmentLaunchContext;
  } | null;
  navigationAfterReferences?: ReactNode;
  navigationBeforeTools?: ReactNode;
  agentsNavigation?: ReactNode;
  integrationsNavigation?: ReactNode;
  modulesNavigation?: ReactNode;
  activeSupplementaryTask?: 'lists' | 'agents' | 'integrations' | 'modules';
  utilityNavigation?: Partial<Record<'help' | 'feedback' | 'google-play-feedback', ReactNode>>;
  documentCloseAction?: ReactNode;
  externalContentActive?: boolean;
}

export function StudioMenu({
  workflowContext = null,
  open,
  onClose,
  ojsAssignment = null,
  navigationAfterReferences,
  navigationBeforeTools,
  agentsNavigation,
  integrationsNavigation,
  modulesNavigation,
  activeSupplementaryTask,
  utilityNavigation,
  documentCloseAction,
  externalContentActive = false,
  initialView,
  directOpen = false,
}: StudioMenuProps) {
  const { t, locale } = useTranslation();
  const manuscriptId = useStudioStore((state) => state.manuscript.id);
  const user = useAuthStore(getCurrentUser);
  const roleCopy = getWorkflowRoleCopy(locale);
  const accountLabel = getHeaderSupplementalCopy(locale).account;
  const logout = useAuthStore((state) => state.logout);
  const authLoading = useAuthStore((state) => state.isLoading);
  const effectiveRole = resolveWorkflowRole(user?.preferences.workflowRole, workflowContext, manuscriptId);
  const focusKey = `${user?.id}:${manuscriptId}:${effectiveRole.source}:${effectiveRole.role}`;
  const [allToolsKey, setAllToolsKey] = useState<string | null>(null);
  const showAllTools = allToolsKey === focusKey;
  const publicationCopy = getPublicationProfileCopy(locale);
  const supplementalCopy = getStudioMenuSupplementalCopy(locale);
  const editorialWorkflowLabel = supplementalCopy.editorialWorkspace;
  const platform = getStudioPlatform();
  const nativeMobile = platform === 'android' || platform === 'ios';
  const [navigationOpen, setNavigationOpen] = useState(!directOpen);
  const navigationToggleRef = useRef<HTMLButtonElement>(null);
  const [activeView, setActiveView] = useState<StudioMenuView | null>(initialView ?? null);
  // The assignment panel itself is document/grant-scoped. Local document
  // import and the existing publication view must not be remounted globally.
  useEffect(() => {
    if (activeView === 'assignments' && !ojsAssignment) {
      setActiveView(null);
      setNavigationOpen(true);
    }
  }, [activeView, ojsAssignment]);
  const isViewActive = (view: StudioMenuView) => !externalContentActive && activeView === view;
  const canShow = (view: Exclude<StudioMenuView, 'account' | 'interface-language'>) => activeView === view || isWorkflowTaskVisible(effectiveRole.role, view, showAllTools);
  const canShowSupplementary = (task: 'lists' | 'agents' | 'integrations' | 'modules') =>
    activeSupplementaryTask === task || isWorkflowTaskVisible(effectiveRole.role, task, showAllTools);
  const hasActiveContent = activeView !== null || externalContentActive;
  const categoryLabels = getWorkspaceMenuLabels(locale);
  const routeNodes: Partial<Record<LegacyMenuRoute, ReactNode>> = {
    'document': canShow('document') ? <MenuButton active={isViewActive('document')} icon={<BookOpen size={18} aria-hidden="true" />} label={t('studio.navigation.document')} onClick={() => setActiveView('document')} /> : null,
    'manuscript': canShow('manuscript') ? <MenuButton active={isViewActive('manuscript')} icon={<FileText size={18} aria-hidden="true" />} label={t('studio.navigation.manuscript')} onClick={() => setActiveView('manuscript')} /> : null,
    'contributors': canShow('contributors') ? <MenuButton active={isViewActive('contributors')} icon={<Users size={18} aria-hidden="true" />} label={t('studio.navigation.contributors')} onClick={() => setActiveView('contributors')} /> : null,
    'translations': canShow('translations') ? <MenuButton active={isViewActive('translations')} icon={<Languages size={18} aria-hidden="true" />} label={translateCatalog(locale, '/translationModel/title')} onClick={() => setActiveView('translations')} /> : null,
    'notes': canShow('notes') ? <MenuButton active={isViewActive('notes')} icon={<StickyNote size={18} aria-hidden="true" />} label={t('studio.navigation.notes')} onClick={() => setActiveView('notes')} /> : null,
    'references': canShow('references') ? <MenuButton active={isViewActive('references')} icon={<Library size={18} aria-hidden="true" />} label={t('studio.navigation.references')} onClick={() => setActiveView('references')} /> : null,
    'history': canShow('history') ? <MenuButton active={isViewActive('history')} icon={<HistoryIcon size={18} aria-hidden="true" />} label={t('studio.navigation.history')} onClick={() => setActiveView('history')} /> : null,
    'validation': canShow('validation') ? <MenuButton active={isViewActive('validation')} icon={<ShieldCheck size={18} aria-hidden="true" />} label={translateCatalog(locale, '/uncataloguedUi/validationModel/title')} onClick={() => setActiveView('validation')} /> : null,
    'editorial-workflow': canShow('editorial-workflow') ? <MenuButton active={isViewActive('editorial-workflow')} icon={<Inbox size={18} aria-hidden="true" />} label={editorialWorkflowLabel} onClick={() => setActiveView('editorial-workflow')} /> : null,
    'assignments': ojsAssignment && canShow('assignments') ? <MenuButton active={isViewActive('assignments')} icon={<UserPlus size={18} aria-hidden="true" />} label={supplementalCopy.assignments} onClick={() => setActiveView('assignments')} /> : null,
    'signatures': canShow('signatures') ? <MenuButton active={isViewActive('signatures')} icon={<Fingerprint size={18} aria-hidden="true" />} label={supplementalCopy.signatures} onClick={() => setActiveView('signatures')} /> : null,
    'publication-editor': canShow('publication-editor') ? <MenuButton active={isViewActive('publication-editor')} icon={<LayoutTemplate size={18} aria-hidden="true" />} label={supplementalCopy.publicationEditor} onClick={() => setActiveView('publication-editor')} /> : null,
    'publication': canShow('publication') ? <MenuButton active={isViewActive('publication')} icon={<Printer size={18} aria-hidden="true" />} label={publicationCopy.navigation} onClick={() => setActiveView('publication')} /> : null,
    'tools': <MenuButton active={isViewActive('tools')} icon={<Wrench size={18} aria-hidden="true" />} label={supplementalCopy.tools} onClick={() => setActiveView('tools')} />,
    'account': user ? <MenuButton active={isViewActive('account')} icon={<UserRound size={18} aria-hidden="true" />} label={accountLabel} onClick={() => setActiveView('account')} /> : null,
    'interface-language': <MenuButton active={isViewActive('interface-language')} icon={<Languages size={18} aria-hidden="true" />} label={t('studio.languageSwitcher')} onClick={() => setActiveView('interface-language')} />,
    'settings': <MenuButton active={isViewActive('settings')} icon={<Settings2 size={18} aria-hidden="true" />} label={t('studio.navigation.settings')} onClick={() => setActiveView('settings')} />,
    lists: canShowSupplementary('lists') ? navigationAfterReferences : null,
    agents: canShowSupplementary('agents') ? agentsNavigation : null,
    integrations: canShowSupplementary('integrations') ? integrationsNavigation : null,
    modules: canShowSupplementary('modules') ? modulesNavigation : null,
    ...utilityNavigation,
  };
  const routesIn = (category: WorkspaceMenuCategory) => Object.keys(routeNodes)
    .filter(route => legacyMenuCategories[route as LegacyMenuRoute] === category && routeNodes[route as LegacyMenuRoute] != null)
    .map(route => <div key={route} data-workspace-legacy-route={route}>{routeNodes[route as LegacyMenuRoute]}</div>);

  const returnHome = () => {
    setActiveView(null);
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    setNavigationOpen(!directOpen);
    if (directOpen) navigationToggleRef.current?.focus({ preventScroll: true });
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open, directOpen]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (!hasActiveContent) {
        onClose();
        return;
      }
      setNavigationOpen(false);
      navigationToggleRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [hasActiveContent, onClose, open]);

  if (!open) return null;

  return (
    <div className={`studio-menu-backdrop${nativeMobile ? ' studio-menu-backdrop--native-mobile' : ''}`} onMouseDown={(event) => {
      if (event.target !== event.currentTarget) return;
      if (!hasActiveContent) onClose();
      else setNavigationOpen(false);
    }}>
      <aside className={`studio-menu-drawer${!hasActiveContent ? ' studio-menu-drawer--navigation-only' : ''}`} role="dialog" aria-modal="true" aria-labelledby="studio-menu-title">
        <header className="studio-menu-header">
          <button
            ref={navigationToggleRef}
            type="button"
            className="studio-menu-close studio-menu-navigation-toggle"
            aria-label={t('studio.menu')}
            title={t('studio.menu')}
            aria-controls="studio-menu-navigation"
            aria-expanded={navigationOpen}
            onClick={() => {
              if (!hasActiveContent && navigationOpen) {
                onClose();
                return;
              }
              setNavigationOpen((current) => !current);
            }}
          ><Menu size={20} aria-hidden="true" /></button>
          <div className="studio-menu-heading"><span className="studio-menu-eyebrow">Open Manuscript Studio</span><h2 id="studio-menu-title">{t('studio.menu')}</h2></div>
          {isViewActive('notes') ? <HeaderFormattingButton /> : <span className="studio-menu-header-spacer" aria-hidden="true" />}
        </header>
        <div data-shared-formatting-host="true" />
        <div className={`studio-menu-body${navigationOpen ? ' studio-menu-body--navigation-open' : ' studio-menu-body--navigation-collapsed'}`}>
          <nav id="studio-menu-navigation" className="studio-menu-navigation" aria-label={t('studio.menu')}
            hidden={!navigationOpen}
            onClick={(event) => {
              const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.studio-menu-nav-button');
              if (!button || button.disabled) return;
              setNavigationOpen(false);
              navigationToggleRef.current?.focus({ preventScroll: true });
            }}
          >
            <button
              type="button"
              data-home-navigation="true"
              className="studio-menu-nav-button"
              onClick={returnHome}
            ><House size={18} aria-hidden="true" /><span>{supplementalCopy.home}</span></button>
            {effectiveRole.role !== 'general' ? (
              <section className="studio-menu-workflow-role" aria-label={roleCopy.current}>
                <strong>{roleCopy.current}: {roleCopy.roles[effectiveRole.role]}</strong>
                <small>{roleCopy.sources[effectiveRole.source]}</small>
                <label>
                  <input type="checkbox" checked={showAllTools} onChange={(event) => setAllToolsKey(event.target.checked ? focusKey : null)} />
                  <span>{roleCopy.showAll}</span>
                </label>
              </section>
            ) : null}
            {nativeMobile ? <>
            <MenuNavGroup category="manuscript" label={supplementalCopy.manuscriptGroup}>
              {routeNodes['document']}
              {routeNodes['manuscript']}
              {routeNodes['contributors']}
              {routeNodes['translations']}
              {routeNodes['notes']}
              {routeNodes['references']}
              {routeNodes.lists}
              {routeNodes['history']}
              {routeNodes['validation']}
            </MenuNavGroup>
            <MenuNavGroup category="editorial" label={supplementalCopy.editorialGroup} hidden={!['editorial-workflow', 'assignments', 'signatures'].some((view) => canShow(view as 'editorial-workflow' | 'assignments' | 'signatures'))}>
              {routeNodes['editorial-workflow']}
              {routeNodes['assignments']}
              {routeNodes['signatures']}
            </MenuNavGroup>
            <MenuNavGroup category="publication" label={supplementalCopy.publicationGroup} hidden={!canShow('publication-editor') && !canShow('publication')}>
              {routeNodes['publication-editor']}
              {routeNodes['publication']}
            </MenuNavGroup>
            <MenuNavGroup category="tools" label={supplementalCopy.toolsGroup}>
              {navigationBeforeTools}
              {routeNodes.agents}
              {routeNodes.integrations}
              {routeNodes['tools']}
            </MenuNavGroup>
            <MenuNavGroup category="preferences" label={supplementalCopy.preferencesGroup}>
              {routeNodes['account']}
              {routeNodes['interface-language']}
              {routeNodes['settings']}
              {routeNodes.modules}
              {routeNodes.help}
              {routeNodes.feedback}
              {routeNodes['google-play-feedback']}
            </MenuNavGroup>
            </> : workspaceMenuCategories.map(category => {
              const nodes = routesIn(category);
              if (!nodes.length && !(category === 'document' && navigationBeforeTools)) return null;
              return <MenuNavGroup key={category} category={category} label={categoryLabels.categories[category]}>
                {category === 'document' ? navigationBeforeTools : null}
                {nodes}
              </MenuNavGroup>;
            })}
          </nav>
          <div className={`studio-menu-content${isViewActive('publication-editor') ? ' studio-menu-content--publication-editor' : ''}${externalContentActive ? ' studio-menu-content--help-open' : ''}${!hasActiveContent ? ' studio-menu-content--empty' : ''}`}>
            {activeView === 'document' ? <DocumentMenuView workflowRole={effectiveRole.role} documentCloseAction={documentCloseAction} onCreated={returnHome} /> : null}
            {activeView === 'manuscript' ? <ManuscriptDataView onNavigate={returnHome} /> : null}
            {activeView === 'contributors' ? <PropertiesPanel /> : null}
            {activeView === 'translations' ? <TranslationPanel key={manuscriptId} active={!externalContentActive} /> : null}
            {activeView === 'validation' ? <ValidationPanel key={manuscriptId} onNavigate={returnHome} /> : null}
            {activeView === 'notes' ? <NotesPanel onNavigate={returnHome} /> : null}
            {activeView === 'references' ? <ReferencesView /> : null}
            {activeView === 'editorial-workflow' ? <NativeEditorialWorkflowPanel /> : null}
            {activeView === 'assignments' && ojsAssignment ? <OjsAssignmentPanel key={JSON.stringify([manuscriptId, ojsAssignment.actorMode, ojsAssignment.context.grant])} actorMode={ojsAssignment.actorMode} context={ojsAssignment.context} /> : null}
            {activeView === 'signatures' ? <AuthorSignaturePanel /> : null}
            {activeView === 'history' ? <HistoryPanel /> : null}
            {activeView === 'publication-editor' ? <PublicationStyleEditor /> : null}
            {activeView === 'publication' ? <PublicationProfilePanel /> : null}
            {activeView === 'tools' ? <ToolsView /> : null}
            {activeView === 'settings' ? <SettingsView /> : null}
            {isViewActive('account') && user ? (
              <section className="studio-menu-view">
                <button type="button" className="studio-menu-account-logout" disabled={authLoading} onClick={() => void logout().catch(() => {})}>
                  <LogOut size={18} aria-hidden="true" /><span>{t('auth.logout')}</span>
                </button>
                <AccountPanel />
              </section>
            ) : null}
            {isViewActive('interface-language') ? (
              <section className="studio-menu-view">
                <div className="studio-menu-view-header"><h3>{t('studio.languageSwitcher')}</h3></div>
                <LanguageSwitcher />
              </section>
            ) : null}
          </div>
        </div>
      </aside>
    </div>
  );
}

interface MenuButtonProps {
  active: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}

function MenuButton({ active, icon, label, onClick }: MenuButtonProps) {
  return <button type="button" className={`studio-menu-nav-button${active ? ' studio-menu-nav-button--active' : ''}`} aria-current={active ? 'page' : undefined} onClick={onClick}>{icon}<span>{label}</span></button>;
}

function MenuNavGroup({ label, children, hidden = false, category }: { label: string; children: ReactNode; hidden?: boolean; category?: WorkspaceMenuCategory | 'manuscript' | 'editorial' | 'publication' | 'tools' | 'preferences' }) {
  if (hidden) return null;
  return <div className="studio-menu-nav-group" data-tile-category={category} role="group" aria-label={label}>
    <span className="studio-menu-nav-group-label" aria-hidden="true">{label}</span>
    {children}
  </div>;
}

function useOwnDeviceStorage(): boolean {
  const currentUser = useAuthStore(getCurrentUser);
  const userId = String(currentUser?.id ?? 'anonymous');
  const [mode, setMode] = useState(() => getDeviceStorageMode(userId));

  useEffect(() => {
    const refresh = () => {
      const nextMode = getDeviceStorageMode(userId);
      if (nextMode !== 'own-device') clearCurrentManuscriptFilePath();
      setMode(nextMode);
    };
    refresh();
    return subscribeDeviceStorageMode(refresh);
  }, [userId]);

  return mode === 'own-device';
}

function DocumentMenuView({
  workflowRole,
  documentCloseAction,
  onCreated,
}: {
  documentCloseAction?: ReactNode;
  onCreated: () => void;
  workflowRole: WorkflowRole;
}) {
  const { t, locale } = useTranslation();
  const loadManuscript = useStudioStore((state) => state.loadManuscript);
  const checkpoint = useStudioStore((state) => state.checkpoint);
  const manuscriptId = useStudioStore(state => state.manuscript.id);
  const [localPath, setLocalPath] = useState(() => getCurrentManuscriptFilePath(manuscriptId));
  useEffect(() => setLocalPath(getCurrentManuscriptFilePath(manuscriptId)), [manuscriptId]);
  const [fileMessage, setFileMessage] = useState('');
  const [fileBusy, setFileBusy] = useState<'save' | 'backup' | 'portable' | 'atomic' | null>(null);
  const [cloudBackupsExpanded, setCloudBackupsExpanded] = useState(false);
  const [documentClosed, setDocumentClosed] = useState(() => !useStudioStore.getState().hasOpenDocument);
  const browserFileInputRef = useRef<HTMLInputElement>(null);
  const native = isNativeStudio();
  const ownDevice = useOwnDeviceStorage();
  const platform = getStudioPlatform();
  const labels = getLocalFileLabels(locale, platform);
  const atomicCopyAvailable = isDesktopAtomicCopyAvailable();
  const atomicCopy = getDesktopAtomicCopyLabels(locale);
  const mobileCopyAvailable = isMobileVerifiedCopyAvailable();
  const mobileCopy = getMobileVerifiedCopyLabels(locale);
  const closeCopy = getCloseDocumentCopy(locale);

  async function openDocument(file?: File): Promise<void> {
    setFileMessage('');
    try {
      if (native) {
        const result = ownDevice ? await openLocalManuscript() : await openPortableManuscript();
        if (!result) return;
        loadManuscript(result.manuscript);
        setLocalPath(ownDevice ? getCurrentManuscriptFilePath(result.manuscript.id) : null);
        setFileMessage(ownDevice ? labels.opened : labels.portableOpened);
      } else {
        if (!file) {
          browserFileInputRef.current?.click();
          return;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const { manuscript } = await readLocalManuscriptBytes(bytes);
        loadManuscript(manuscript);
        setLocalPath(null);
        setFileMessage(labels.opened);
      }
      clearDocumentClosedState();
      setDocumentClosed(false);
      onCreated();
    } catch (error) {
      setFileMessage(error instanceof Error ? error.message : String(error));
    } finally {
      if (browserFileInputRef.current) browserFileInputRef.current.value = '';
    }
  }

  async function closeDocument(): Promise<void> {
    if (!window.confirm(closeCopy.confirm)) return;
    await closeCurrentDocument();
    setDocumentClosed(!useStudioStore.getState().hasOpenDocument);
    setLocalPath(null);
    setFileMessage('');
    onCreated();
  }

  async function saveNative(asNewFile = false): Promise<void> {
    if (!ownDevice || documentClosed) return;
    setFileBusy('save');
    setFileMessage('');
    try {
      checkpoint('manual');
      const current = useStudioStore.getState().manuscript;
      const path = asNewFile ? await saveLocalManuscriptAs(current) : await saveLocalManuscript(current, async () => {
        try {
          await flushNativeSaveRecoveryCheckpoint(current);
        } catch {
          throw new Error(getNativeSaveCheckpointFailureLabel(locale));
        }
      });
      if (!path) {
        setFileMessage(labels.cancelled);
        return;
      }
      if (useStudioStore.getState().manuscript.id === current.id) {
        setLocalPath(path);
        setFileMessage(labels.saved);
      }
    } catch (error) {
      setFileMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setFileBusy(null);
    }
  }

  async function saveAtomicCopy(): Promise<void> {
    if (documentClosed || !atomicCopyAvailable) return;
    setFileBusy('atomic');
    setFileMessage('');
    try {
      checkpoint('manual');
      const current = useStudioStore.getState().manuscript;
      const receipt = await saveAtomicNewManuscriptCopy(current);
      setFileMessage(!receipt ? labels.cancelled
        : !receipt.locationCurrent ? atomicCopy.locationWarning
          : !receipt.directorySynced ? atomicCopy.syncWarning : atomicCopy.saved);
    } catch (error) {
      setFileMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setFileBusy(null);
    }
  }

  async function saveMobileCopy(): Promise<void> {
    if (documentClosed || !mobileCopyAvailable) return;
    setFileBusy('atomic');
    setFileMessage('');
    try {
      checkpoint('manual');
      const current = useStudioStore.getState().manuscript;
      setFileMessage(await saveMobileVerifiedManuscriptCopy(current) ? mobileCopy.saved : labels.cancelled);
    } catch (error) {
      setFileMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setFileBusy(null);
    }
  }

  async function savePortableCopy(): Promise<void> {
    if (documentClosed) return;
    setFileBusy('portable');
    setFileMessage('');
    try {
      checkpoint('manual');
      const current = useStudioStore.getState().manuscript;
      const path = await savePortableManuscriptCopy(current);
      setFileMessage(path ? labels.portableSaved : labels.cancelled);
      setLocalPath(null);
    } catch (error) {
      setFileMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setFileBusy(null);
    }
  }

  async function savePortableBackup(): Promise<void> {
    if (documentClosed) return;
    setFileBusy('backup');
    setFileMessage(labels.backupSaving);
    try {
      checkpoint('export');
      const current = useStudioStore.getState().manuscript;
      const packaged = await buildOmiContainer(current);
      if (!packaged.validForExport) {
        const detail = packaged.diagnostics
          .filter((diagnostic) => diagnostic.severity === 'error')
          .map((diagnostic) => diagnostic.message)
          .join(' ');
        throw new Error(detail || labels.backupFailed);
      }
      const delivery = await saveExportBlob(packaged.blob, packaged.fileName);
      setFileMessage(delivery.saved ? labels.backupSaved : labels.cancelled);
    } catch (error) {
      setFileMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setFileBusy(null);
    }
  }

  const atomicCopyAction = atomicCopyAvailable ? (
    <button type="button" className="studio-menu-secondary-action" disabled={fileBusy !== null || documentClosed}
      title={atomicCopy.description} onClick={() => void saveAtomicCopy()}>
      <SaveAll size={16} aria-hidden="true" />{fileBusy === 'atomic' ? labels.saving : atomicCopy.label}
    </button>
  ) : null;

  const mobileCopyAction = mobileCopyAvailable ? (
    <button type="button" className="studio-menu-secondary-action" disabled={fileBusy !== null || documentClosed}
      title={mobileCopy.description} onClick={() => void saveMobileCopy()}>
      <SaveAll size={16} aria-hidden="true" />{fileBusy === 'atomic' ? labels.saving : mobileCopy.label}
    </button>
  ) : null;

  const ownDeviceSaveCard = native && ownDevice ? (
    <div className="studio-tool-card">
      <div>
        <strong>{labels.localTitle}</strong>
        <p>{labels.localDescription}</p>
        <small>{formatNativeLocation(localPath, platform, labels)}</small>
        {platform === 'android' ? <small>{labels.androidProviderHint}</small> : null}
        {fileMessage ? <p role="status">{fileMessage}</p> : null}
      </div>
      <div className="studio-tool-actions">
        <button type="button" className="studio-menu-primary-action" disabled={fileBusy !== null || documentClosed} onClick={() => void saveNative(false)}>
          <Save size={16} aria-hidden="true" />{fileBusy === 'save' ? labels.saving : labels.save}
        </button>
        <button type="button" className="studio-menu-secondary-action" disabled={fileBusy !== null || documentClosed} onClick={() => void saveNative(true)}>
          <SaveAll size={16} aria-hidden="true" />{labels.saveAs}
        </button>
        {atomicCopyAction}
        {mobileCopyAction}
        {platform === 'android' ? (
          <button type="button" className="studio-menu-secondary-action" disabled={fileBusy !== null || documentClosed} onClick={() => void savePortableBackup()}>
            <SaveAll size={16} aria-hidden="true" />{fileBusy === 'backup' ? labels.backupSaving : labels.portableBackup}
          </button>
        ) : null}
      </div>
    </div>
  ) : null;

  const sharedDeviceSaveCard = native && !ownDevice ? (
    <div className="studio-tool-card">
      <div>
        <strong>{labels.sharedTitle}</strong>
        <p>{labels.sharedDescription}</p>
        {fileMessage ? <p role="status">{fileMessage}</p> : null}
      </div>
      <div className="studio-tool-actions">
        <button type="button" className="studio-menu-secondary-action" disabled={fileBusy !== null || documentClosed} onClick={() => void savePortableCopy()}>
          <Usb size={16} aria-hidden="true" />{fileBusy === 'portable' ? labels.saving : labels.savePortable}
        </button>
        {atomicCopyAction}
        {mobileCopyAction}
        <button type="button" className="studio-menu-secondary-action" disabled={fileBusy !== null || documentClosed} onClick={() => void savePortableBackup()}>
          <SaveAll size={16} aria-hidden="true" />{fileBusy === 'backup' ? labels.backupSaving : labels.portableBackup}
        </button>
      </div>
    </div>
  ) : null;

  const nativeSaveCard = ownDevice ? ownDeviceSaveCard : sharedDeviceSaveCard;

  const openTitle = native
    ? (ownDevice ? labels.openTitle : labels.portableOpenTitle)
    : labels.openTitle;
  const openDescription = native
    ? (ownDevice ? labels.openDescription : labels.portableOpenDescription)
    : labels.openDescription;
  const openLabel = native
    ? (ownDevice ? labels.open : labels.openPortable)
    : labels.open;

  return <section className="studio-menu-view studio-menu-view--document">
    <div className="studio-menu-view-header"><div><h3>{t('studio.document.title')}</h3><p>{t('studio.document.description')}</p></div></div>
    <NewDocumentActions onCreated={onCreated} />
    <div className="studio-tool-card" data-document-lifecycle="true">
      <div>
        <strong>{openTitle}</strong>
        <p>{openDescription}</p>
        {native && ownDevice ? <small>{formatNativeLocation(localPath, platform, labels)}</small> : null}
        {fileMessage ? <p role="status" aria-live="polite">{fileMessage}</p> : null}
      </div>
      <div className="studio-tool-actions">
        {!native && !documentCloseAction ? (
          <input
            ref={browserFileInputRef}
            type="file"
            accept="*/*"
            hidden
            onChange={(event) => void openDocument(event.target.files?.[0])}
          />
        ) : null}
        {native || !documentCloseAction ? (
          <button type="button" className="studio-menu-primary-action" onClick={() => void openDocument()}>
            {native && !ownDevice ? <Usb size={16} aria-hidden="true" /> : <FolderOpen size={16} aria-hidden="true" />}
            {openLabel}
          </button>
        ) : null}
        {documentCloseAction ?? (!documentClosed ? (
          <button type="button" className="studio-menu-secondary-action studio-menu-danger-action" data-document-close="true" onClick={() => void closeDocument()}>
            <CircleX size={16} aria-hidden="true" />
            {closeCopy.label}
          </button>
        ) : null)}
      </div>
    </div>
    {nativeSaveCard}
    {!native ? <div className="studio-tool-card"><div><strong>{labels.portableBackup}</strong></div><div className="studio-tool-actions"><button type="button" className="studio-menu-secondary-action" disabled={fileBusy !== null || documentClosed} onClick={() => void savePortableBackup()}><SaveAll size={16} aria-hidden="true" />{fileBusy === 'backup' ? labels.backupSaving : labels.portableBackup}</button></div></div> : null}
    {!documentClosed ? (
      <div className="studio-tool-card" data-document-cloud-backup="true">
        <div className="studio-tool-actions">
          <button
            type="button"
            className="studio-menu-secondary-action"
            aria-expanded={cloudBackupsExpanded}
            onClick={() => setCloudBackupsExpanded((expanded) => !expanded)}
          >
            {getCloudStorageCopy(locale).backupTitle}
          </button>
        </div>
        {cloudBackupsExpanded ? <CloudStorageSettings view="documents" onOpened={onCreated} /> : null}
      </div>
    ) : null}
    <ProfileSavedDocumentsSection onOpened={onCreated} />
    <DocxImportPanel workflowRole={workflowRole} onImported={onCreated} />
    <OdtImportPanel workflowRole={workflowRole} onImported={onCreated} />
  </section>;
}

function ManuscriptDataView({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useTranslation();
  const manuscript = useStudioStore((state) => state.manuscript);
  const setAbstract = useStudioStore((state) => state.setAbstract);
  return (
    <section className="studio-menu-view studio-menu-view--manuscript">
      <div className="studio-menu-view-header">
        <div>
          <h3>{t('studio.manuscript.title')}</h3>
          <p>{t('studio.manuscript.description')}</p>
        </div>
      </div>
      <div className="studio-manuscript-overview-grid">
        <div className="studio-manuscript-fields">
          <label>
            <span>{t('manuscript.abstract')}</span>
            <textarea
              dir="auto"
              lang={manuscript.locale}
              value={manuscript.abstract ?? ''}
              onChange={(event) => setAbstract(event.target.value)}
            />
          </label>
        </div>
        <div className="studio-manuscript-overview-side">
          <KeywordEditor />
          <ManuscriptLanguageField />
          <SectionNumberingControl />
        </div>
      </div>
      <ScholarlyMetadataPanel />
      <div className="studio-menu-mobile-structure">
        <SectionStructurePanel onNavigate={onNavigate} />
      </div>
    </section>
  );
}

function ReferencesView() {
  return <section className="studio-menu-view studio-menu-view--references"><ReferencesPanel /><CrossReferencePanel /></section>;
}

function ToolsView() {
  const { t, locale } = useTranslation();
  const supplementalCopy = getStudioMenuSupplementalCopy(locale);
  const manuscript = useStudioStore((state) => state.manuscript);
  const selectedSectionId = useStudioStore((state) => state.selectedSectionId);
  const selectedSection = manuscript.sections.find((section) => section.id === selectedSectionId);
  const semanticSection = selectedSection ? {
    id: selectedSection.id,
    title: selectedSection.title,
    blocks: selectedSection.blocks.map((block) => ({
      id: block.id,
      type: block.type,
      content: parseBlockContent(block.content),
    })),
  } : null;

  return <section className="studio-menu-view studio-menu-view--tools"><div className="studio-menu-view-header"><div><h3>{supplementalCopy.tools}</h3><p>{t('studio.tools.description')}</p></div></div>
    <AssetContainerPanel />
    <details className="studio-technical-details"><summary>{t('studio.tools.technicalData')}</summary><p>{t('studio.tools.technicalDescription')}</p><div className="studio-json-header"><strong>{t('studio.tools.liveJson')}</strong><span>{t('studio.tools.synced')}</span></div><pre className="studio-json-view"><code>{JSON.stringify(semanticSection, null, 2)}</code></pre></details></section>;
}

function SettingsView() {
  const { t } = useTranslation();
  return <section className="studio-menu-view studio-menu-view--settings"><div className="studio-menu-view-header"><div><h3>{t('studio.settings.title')}</h3><p>{t('studio.settings.description')}</p></div></div><MenuAppearanceSettings /><EditorMemorySettings /><ResearchModuleSettings /><ContentLanguageSettings /><CloudStorageSettings /></section>;
}

function formatNativeLocation(
  path: string | null,
  platform: StudioPlatform,
  labels: LocalFileLabels,
): string {
  if (!path) return labels.noFile;
  if (platform === 'android' || isAndroidDocumentUri(path)) return labels.targetSelected;
  return path;
}

function getCloseDocumentCopy(locale: string) {
  const catalogCopy = getCatalogSurface(locale, 'interface', 'studioMenuCloseDocument');
  if (catalogCopy) return catalogCopy;

  if (locale === 'hu') return {
    label: 'Dokumentum bezárása',
    confirm: 'Bezárja az aktuális dokumentumot? A dokumentum kikerül a visszaállított munkamenetből. A külön fájlba vagy külső rendszerbe még el nem mentett tartalom elveszhet.',
  };
  if (locale === 'de') return {
    label: 'Dokument schließen',
    confirm: 'Aktuelles Dokument schließen? Es wird aus der wiederhergestellten Sitzung entfernt. Inhalte, die noch nicht in einer separaten Datei oder einem externen System gespeichert wurden, können verloren gehen.',
  };
  return {
    label: 'Close document',
    confirm: 'Close the current document? It will be removed from the restored session. Content not yet saved to a separate file or external system may be lost.',
  };
}

function parseBlockContent(content: string): unknown {
  if (content.trim().length === 0) return { type: 'doc', content: [{ type: 'paragraph' }] };
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return { legacyText: content };
  }
}
