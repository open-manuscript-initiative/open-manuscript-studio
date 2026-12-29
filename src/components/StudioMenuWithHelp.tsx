import { captureDocumentScope } from '../services/documentScope';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { Bot, Boxes, CircleHelp, CircleX, ExternalLink, FolderOpen, ListTree, MessageSquareText, Plug, UploadCloud } from 'lucide-react';
import { Component, lazy, Suspense, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { closeCurrentDocument } from '../app/documentLifecycle';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { getLocalizedHelpCopy } from '../i18n/helpResolver';
import { getStudioFeedbackCopy } from '../i18n/studioFeedbackTranslations';
import { getGooglePlayFeedbackCopy } from '../i18n/googlePlayFeedbackTranslations';
import { getLocalFileLabels } from '../i18n/nativeStorageTranslations';
import { getStudioPlatform } from '../mobile/platform/platform';
import { isNativeStudio } from '../services/nativeManuscriptFile';
import { openStudioGooglePlay } from '../services/googlePlayFeedback';
import type { OjsAssignmentLaunchContext } from '../services/ojsAssignmentApi';
import type { OmpNativeAuthorContext } from '../integrations/omp/importOmpLaunch';
import { sendAuthorRevisionToOmp } from '../services/ompNativeApi';
import { readLocalManuscriptBytes } from '../services/localManuscriptImport';
import { LongTaskStatus } from './LongTaskStatus';
import { getModuleShellCopy } from '../modules/moduleShellTranslations';
import { StudioMenu } from './StudioMenu';
import { resolveWorkflowRole, type ExternalWorkflowContext } from '../model/workflowRole';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { availableDirectWorkspaceRoutes, isLegacyStudioView, type DirectWorkspaceRoute } from '../workspace/unifiedMenu';
import { getAgentsLabel, getIntegrationsLabel, getListsLabel } from '../i18n/workspaceMenuLabels';
import './StudioMenuWithHelp.css';

const LazyHelpPanel = lazy(async () => {
  const module = await import('./HelpPanel');
  return { default: module.HelpPanel };
});

const LazyStudioFeedbackPanel = lazy(async () => {
  const module = await import('./StudioFeedbackPanel');
  return { default: module.StudioFeedbackPanel };
});

const LazyIntegrationExecutionWorkspace = lazy(async () => {
  const module = await import('./IntegrationExecutionWorkspace');
  return { default: module.IntegrationExecutionWorkspace };
});

const LazyIntegrationsPanel = lazy(async () => {
  const module = await import('./IntegrationsPanel');
  return { default: module.IntegrationsPanel };
});

const LazyListsPanel = lazy(async () => {
  const module = await import('./ListsPanel');
  return { default: module.ListsPanel };
});

const LazyOmiAgentsWorkspace = lazy(async () => {
  const module = await import('./OmiAgentsWorkspace');
  return { default: module.OmiAgentsWorkspace };
});

const LazyModuleManagerPanel = lazy(async () => {
  const module = await import('../modules/ModuleManagerPanel');
  return { default: module.ModuleManagerPanel };
});

interface StudioMenuWithHelpProps {
  initialRoute?: DirectWorkspaceRoute;
  workflowContext?: ExternalWorkflowContext | null;
  open: boolean;
  onClose: () => void;
  ojsAssignment?: { actorMode: 'editor' | 'author'; context: OjsAssignmentLaunchContext } | null;
  ompAuthorContext?: OmpNativeAuthorContext | null;
}

export function StudioMenuWithHelp({
  workflowContext = null,
  open,
  onClose,
  ojsAssignment = null,
  ompAuthorContext = null,
  initialRoute,
}: StudioMenuWithHelpProps) {
  const { t, locale } = useTranslation();
  const copy = getLocalizedHelpCopy(locale);
  const integrationsLabel = getIntegrationsLabel(locale);
  const agentsLabel = getAgentsLabel(locale);
  const modulesLabel = getModuleShellCopy(locale).navigation;
  const listsLabel = getListsLabel(locale);
  const closeDocumentCopy = getCloseDocumentCopy(locale);
  const platform = getStudioPlatform();
  const localFileLabels = getLocalFileLabels(locale, platform);
  const native = isNativeStudio();
  const manuscriptId = useStudioStore((state) => state.manuscript.id);
  const user = useAuthStore(getCurrentUser);
  const role = resolveWorkflowRole(user?.preferences.workflowRole, workflowContext, manuscriptId);
  const directRoute = initialRoute && availableDirectWorkspaceRoutes({ role: role.role, hasUser: Boolean(user), hasAssignment: Boolean(ojsAssignment) }).includes(initialRoute)
    ? initialRoute : undefined;
  const loadManuscript = useStudioStore((state) => state.loadManuscript);
  const browserFileInputRef = useRef<HTMLInputElement>(null);
  const hasOpenDocument = useStudioStore(state => state.hasOpenDocument);
  const [browserOpenMessage, setBrowserOpenMessage] = useState('');
  const [helpOpen, setHelpOpen] = useState(directRoute === 'help');
  const [feedbackOpen, setFeedbackOpen] = useState(directRoute === 'feedback');
  const [playFeedbackError, setPlayFeedbackError] = useState('');
  const [integrationsOpen, setIntegrationsOpen] = useState(directRoute === 'integrations');
  const [agentsOpen, setAgentsOpen] = useState(directRoute === 'agents');
  const [listsOpen, setListsOpen] = useState(directRoute === 'lists');
  const [modulesOpen, setModulesOpen] = useState(directRoute === 'modules');
  const [navigationHost, setNavigationHost] = useState<HTMLElement | null>(null);
  const [contentHost, setContentHost] = useState<HTMLElement | null>(null);
  const externalContentActive = helpOpen || feedbackOpen || integrationsOpen || agentsOpen || listsOpen || modulesOpen;

  useEffect(() => {
    if (!open) {
      setHelpOpen(false); setFeedbackOpen(false); setIntegrationsOpen(false); setAgentsOpen(false); setListsOpen(false); setModulesOpen(false);
      setNavigationHost(null); setContentHost(null); return;
    }
    setNavigationHost(document.querySelector<HTMLElement>('.studio-menu-navigation'));
    setContentHost(document.querySelector<HTMLElement>('.studio-menu-content'));
  }, [open]);

  useEffect(() => {
    if (!navigationHost) return;
    const closePortalOnOtherNavigation = (event: MouseEvent) => {
      const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.studio-menu-nav-button');
      if (!button) return;
      if (button.dataset.helpNavigation !== 'true') setHelpOpen(false);
      if (button.dataset.feedbackNavigation !== 'true') setFeedbackOpen(false);
      if (button.dataset.integrationsNavigation !== 'true') setIntegrationsOpen(false);
      if (button.dataset.agentsNavigation !== 'true') setAgentsOpen(false);
      if (button.dataset.listsNavigation !== 'true') setListsOpen(false);
      if (button.dataset.modulesNavigation !== 'true') setModulesOpen(false);
    };
    navigationHost.addEventListener('click', closePortalOnOtherNavigation);
    return () => navigationHost.removeEventListener('click', closePortalOnOtherNavigation);
  }, [navigationHost]);

  const closeExternalViews = () => { setHelpOpen(false); setFeedbackOpen(false); setIntegrationsOpen(false); setAgentsOpen(false); setListsOpen(false); setModulesOpen(false); };
  const requestDocumentClose = () => {
    if (!window.confirm(closeDocumentCopy.confirm)) return;
    onClose();
    void closeCurrentDocument();
  };

  async function openBrowserDocument(file: File | undefined): Promise<void> {
    if (!file) return;
    setBrowserOpenMessage('');
    const checkAccount = captureDocumentScope();
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      checkAccount();
      const { manuscript } = await readLocalManuscriptBytes(bytes);
      checkAccount();
      loadManuscript(manuscript);
      setBrowserOpenMessage(localFileLabels.opened);
      onClose();
    } catch (error) {
      setBrowserOpenMessage(error instanceof Error ? error.message : String(error));
    } finally {
      if (browserFileInputRef.current) browserFileInputRef.current.value = '';
    }
  }

  const listsNavigation = (
    <button type="button" data-lists-navigation="true" className={`studio-menu-nav-button${listsOpen ? ' studio-menu-nav-button--active' : ''}`} aria-current={listsOpen ? 'page' : undefined} onClick={() => { closeExternalViews(); setListsOpen(true); }}><ListTree size={18} aria-hidden="true" /><span>{listsLabel}</span></button>
  );
  const agentsNavigation = (
    <button type="button" data-agents-navigation="true" className={`studio-menu-nav-button${agentsOpen ? ' studio-menu-nav-button--active' : ''}`} aria-current={agentsOpen ? 'page' : undefined} onClick={() => { closeExternalViews(); setAgentsOpen(true); }}><Bot size={18} aria-hidden="true" /><span>{agentsLabel}</span></button>
  );
  const integrationsNavigation = (
    <button type="button" data-integrations-navigation="true" className={`studio-menu-nav-button${integrationsOpen ? ' studio-menu-nav-button--active' : ''}`} aria-current={integrationsOpen ? 'page' : undefined} onClick={() => { closeExternalViews(); setIntegrationsOpen(true); }}><Plug size={18} aria-hidden="true" /><span>{integrationsLabel}</span></button>
  );
  const modulesNavigation = (
    <button type="button" data-modules-navigation="true" className={'studio-menu-nav-button' + (modulesOpen ? ' studio-menu-nav-button--active' : '')} aria-current={modulesOpen ? 'page' : undefined} onClick={() => { closeExternalViews(); setModulesOpen(true); }}><Boxes size={18} aria-hidden="true" /><span>{modulesLabel}</span></button>
  );
  const feedbackLabel = getStudioFeedbackCopy(locale).heading;
  const playFeedbackCopy = getGooglePlayFeedbackCopy(locale);
  async function openPlayFeedback(): Promise<void> {
    setPlayFeedbackError('');
    try {
      await openStudioGooglePlay();
    } catch {
      setPlayFeedbackError(playFeedbackCopy.error);
    }
  }
  const utilityNavigation = {
    help: <button type="button" data-help-navigation="true" className={`studio-menu-nav-button${helpOpen ? ' studio-menu-nav-button--active' : ''}`} aria-current={helpOpen ? 'page' : undefined} onClick={() => { closeExternalViews(); setHelpOpen(true); }}><CircleHelp size={18} aria-hidden="true" /><span>{copy.navigation}</span></button>,
    feedback: <button type="button" data-feedback-navigation="true" className={`studio-menu-nav-button${feedbackOpen ? ' studio-menu-nav-button--active' : ''}`} aria-current={feedbackOpen ? 'page' : undefined} onClick={() => { closeExternalViews(); setFeedbackOpen(true); }}><MessageSquareText size={18} aria-hidden="true" /><span>{feedbackLabel}</span></button>,
    'google-play-feedback': platform === 'android' ? (
      <>
        <button type="button" data-google-play-feedback="true" className="studio-menu-nav-button" onClick={() => void openPlayFeedback()}><ExternalLink size={18} aria-hidden="true" /><span>{playFeedbackCopy.label}</span></button>
        {playFeedbackError ? <span role="alert">{playFeedbackError}</span> : null}
      </>
    ) : null,
  };
  const documentCloseAction = (
    <>
      {!native ? (
        <>
          <input
            ref={browserFileInputRef}
            type="file"
            accept="*/*"
            hidden
            onChange={(event) => void openBrowserDocument(event.target.files?.[0])}
          />
          <button
            type="button"
            className="studio-menu-primary-action"
            onClick={() => browserFileInputRef.current?.click()}
          >
            <FolderOpen size={16} aria-hidden="true" />
            <span>{localFileLabels.open}</span>
          </button>
          {browserOpenMessage ? <span role="status" aria-live="polite">{browserOpenMessage}</span> : null}
        </>
      ) : null}
      {ompAuthorContext ? <OmpRevisionAction key={JSON.stringify([manuscriptId, ompAuthorContext.id])}
        context={ompAuthorContext} locale={locale} manuscriptId={manuscriptId} userId={user?.id} /> : null}
      {hasOpenDocument ? (
        <button type="button" data-document-close="true" className="studio-menu-secondary-action studio-menu-danger-action" onClick={requestDocumentClose}><CircleX size={16} aria-hidden="true" /><span>{closeDocumentCopy.label}</span></button>
      ) : null}
    </>
  );

  return <>
    <StudioMenu
      initialView={directRoute && isLegacyStudioView(directRoute) ? directRoute : undefined}
      directOpen={Boolean(directRoute)}
      workflowContext={workflowContext}
      open={open}
      onClose={onClose}
      ojsAssignment={ojsAssignment}
      navigationAfterReferences={listsNavigation}
      agentsNavigation={agentsNavigation}
      integrationsNavigation={integrationsNavigation}
      modulesNavigation={modulesNavigation}
      activeSupplementaryTask={listsOpen ? 'lists' : agentsOpen ? 'agents' : integrationsOpen ? 'integrations' : modulesOpen ? 'modules' : undefined}
      utilityNavigation={utilityNavigation}
      documentCloseAction={documentCloseAction}
      externalContentActive={externalContentActive}
    />
    {contentHost && listsOpen ? createPortal(
      <div className="studio-help-portal studio-lists-portal">
        <Suspense fallback={<LongTaskStatus message={t('common.loading')} />}>
          <LazyListsPanel onNavigate={onClose} />
        </Suspense>
      </div>,
      contentHost,
    ) : null}
    {contentHost && modulesOpen ? createPortal(
      <div className="studio-help-portal studio-module-portal">
        <ModulePanelErrorBoundary locale={locale}>
          <Suspense fallback={<LongTaskStatus message={t('common.loading')} />}>
            <LazyModuleManagerPanel />
          </Suspense>
        </ModulePanelErrorBoundary>
      </div>,
      contentHost,
    ) : null}
    {contentHost && agentsOpen ? createPortal(
      <div className="studio-help-portal studio-agents-portal">
        <Suspense fallback={<LongTaskStatus message={t('common.loading')} />}>
          <LazyOmiAgentsWorkspace />
        </Suspense>
      </div>,
      contentHost,
    ) : null}
    {contentHost && integrationsOpen ? createPortal(
      <div className="studio-help-portal studio-integrations-portal">
        <Suspense fallback={<LongTaskStatus message={t('common.loading')} />}>
          <LazyIntegrationsPanel />
          <LazyIntegrationExecutionWorkspace />
        </Suspense>
      </div>,
      contentHost,
    ) : null}
    {contentHost && helpOpen ? createPortal(
      <div className="studio-help-portal">
        <Suspense fallback={<LongTaskStatus message={t('common.loading')} />}>
          <LazyHelpPanel />
        </Suspense>
      </div>,
      contentHost,
    ) : null}
    {contentHost && feedbackOpen ? createPortal(
      <div className="studio-help-portal">
        <Suspense fallback={<LongTaskStatus message={t('common.loading')} />}>
          <LazyStudioFeedbackPanel />
        </Suspense>
      </div>,
      contentHost,
    ) : null}
  </>;
}

function getOmpRevisionCopy(locale: string) {
  const catalogCopy = getCatalogSurface(locale, 'interface', 'ompRevision');
  if (catalogCopy) return catalogCopy;

  if (locale === 'hu') {
    return {
      label: 'Javított kézirat küldése az OMP-be',
      sending: 'Küldés az OMP-be…',
      sent: 'A javított kézirat bekerült az aktuális OMP lektorálási fordulóba.',
      failed: 'A javított kéziratot nem sikerült elküldeni az OMP-be.',
      notWritable: 'Az OMP jelenlegi munkafolyamata nem enged szerzői javításfeltöltést.',
    };
  }
  if (locale === 'de') {
    return {
      label: 'Überarbeitete Fassung an OMP senden',
      sending: 'Wird an OMP gesendet…',
      sent: 'Die überarbeitete Fassung wurde in die aktuelle OMP-Begutachtungsrunde übertragen.',
      failed: 'Die überarbeitete Fassung konnte nicht an OMP gesendet werden.',
      notWritable: 'Der aktuelle OMP-Workflow erlaubt keine Autorenüberarbeitung.',
    };
  }
  return {
    label: 'Send revised manuscript to OMP',
    sending: 'Sending to OMP…',
    sent: 'The revised manuscript was added to the current OMP review round.',
    failed: 'The revised manuscript could not be sent to OMP.',
    notWritable: 'The current OMP workflow does not allow an author revision upload.',
  };
}

/** Keep external operation state separate from the persistent local menu. */
function OmpRevisionAction({ context, locale, manuscriptId, userId }: {
  context: OmpNativeAuthorContext; locale: string; manuscriptId: string; userId: string | undefined;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const copy = getOmpRevisionCopy(locale);
  async function sendRevision(): Promise<void> {
    const current = useStudioStore.getState();
    const manuscript = current.manuscript;
    if (!context.writable || busy || !userId || !current.hasOpenDocument
      || manuscript.id !== manuscriptId || getCurrentUser(useAuthStore.getState())?.id !== userId) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await sendAuthorRevisionToOmp(context.id, manuscript);
      setMessage(result.written ? copy.sent : copy.failed);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : copy.failed);
    } finally { setBusy(false); }
  }
  return <>
    <button type="button" className="studio-menu-primary-action" disabled={!context.writable || busy}
      onClick={() => void sendRevision()} title={!context.writable ? copy.notWritable : undefined}>
      <UploadCloud size={16} aria-hidden="true" />
      <span>{busy ? copy.sending : copy.label}</span>
    </button>
    {message ? <span role="status" aria-live="polite">{message}</span> : null}
  </>;
}

function getCloseDocumentCopy(locale: string) {
  const catalogCopy = getCatalogSurface(locale, 'interface', 'helpMenuCloseDocument');
  if (catalogCopy) return catalogCopy;

  if (locale === 'hu') return { label: 'Dokumentum bezárása', confirm: 'Bezárja az aktuális dokumentumot? A dokumentum kikerül a visszaállított munkamenetből. A külön fájlba vagy külső rendszerbe még el nem mentett tartalom elveszhet.' };
  if (locale === 'de') return { label: 'Dokument schließen', confirm: 'Aktuelles Dokument schließen? Es wird aus der wiederhergestellten Sitzung entfernt. Inhalte, die noch nicht in einer separaten Datei oder einem externen System gespeichert wurden, können verloren gehen.' };
  return { label: 'Close document', confirm: 'Close the current document? It will be removed from the restored session. Content not yet saved to a separate file or external system may be lost.' };
}


interface ModulePanelErrorBoundaryProps {
  locale: string;
  children: ReactNode;
}

interface ModulePanelErrorBoundaryState {
  failed: boolean;
}

/** Also catches a failed lazy import before the research modules panel can render. */
class ModulePanelErrorBoundary extends Component<
  ModulePanelErrorBoundaryProps,
  ModulePanelErrorBoundaryState
> {
  state: ModulePanelErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ModulePanelErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Research modules panel failed to load.', error, info);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;

    const copy = this.props.locale === 'hu'
      ? { message: 'A kutatási modulok nézete nem tölthető be.', reload: 'Studio újratöltése' }
      : this.props.locale === 'de'
        ? { message: 'Die Ansicht der Forschungsmodule kann nicht geladen werden.', reload: 'Studio neu laden' }
        : { message: 'The research modules view could not be loaded.', reload: 'Reload Studio' };

    return (
      <div role="alert" className="studio-help-portal">
        <p>{copy.message}</p>
        <button type="button" onClick={() => window.location.reload()}>{copy.reload}</button>
      </div>
    );
  }
}
