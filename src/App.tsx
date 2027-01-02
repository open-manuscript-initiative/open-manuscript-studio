import { SignatureMonitor } from './components/SignatureMonitor';
import { PublicPrivacyPage } from './components/PrivacyNotice';
import { createStudioDocumentSessions } from './app/documentSessions';
import { clearDocumentClosedState } from './app/documentCloseState';
import { currentOfficeWorkspace } from './app/docxImportActions';
import { useReviewedOfficeConfirmation } from './app/useReviewedOfficeConfirmation';
import {
  useCallback,
  useSyncExternalStore,
  useEffect,
  useRef,
  useState,
} from 'react';

import { AuthGate } from './auth/AuthGate';
import { LoginPage } from './auth/LoginPage';
import { RegisterPage } from './auth/RegisterPage';
import { CollaborationInvitationGate } from './components/CollaborationInvitationGate';
import { CollaborationInbox } from './components/CollaborationInbox';

import {
  getRestoredDesktopSession,
  startupOfficeRecovery,
} from './app/lastSessionPersistence';
import { useStudioStore } from './app/useStudioStore';
import { AppLayout } from './components/AppLayout';
import { ManuscriptWorkspaceShell } from './components/ManuscriptWorkspaceShell';
import { ClosedDocumentScreen } from './components/ClosedDocumentScreen';
import { ProofreadingController } from './components/ProofreadingController';
import { NoteHoverPreview } from './components/NoteHoverPreview';
import { ExternalDocumentSourceReview } from './components/ExternalDocumentSourceReview';
import { StartupOfficeRecoveryReview } from './components/StartupOfficeRecoveryReview';
import { SessionStorageConflictNotice } from './components/SessionStorageConflictNotice';
import {
  DesktopDocumentTabs,
} from './components/DesktopDocumentTabs';
import { StudioUpdatePrompt } from './components/DesktopUpdatePrompt';
import { EditorPane } from './components/EditorPane';
import { ReviewPortal } from './components/ReviewPortal';
import { SearchReplaceOverlay } from './components/SearchReplaceOverlay';
import { StudioMenuWithHelp } from './components/StudioMenuWithHelp';
import { matchesExternalWorkspaceScope, workflowContextFromHandoff, type ExternalWorkspaceScope, type ExternalWorkflowContext } from './model/workflowRole';
import { matchesWorkspaceHandoffScope, type WorkspaceHandoffScope } from './workspace/workflowBoundary';
import type { DirectWorkspaceRoute } from './workspace/unifiedMenu';
import {
  createManuscriptFromOmpLaunch,
  fetchOmpHandoff,
  type OmpNativeAuthorContext,
} from './integrations/omp/importOmpLaunch';
import { createVolumeFromOmpHandoff, fetchOmpVolumeHandoff, isSameOmpVolume, type OmpVolumeHandoff } from './integrations/omp/importOmpVolume';
import { appendNewOmpChapters, compareOmpVolume, refreshOmpPublicationMatter, previewOmpChapter, keepLocalOmpChapter, acceptIncomingOmpChapter, type OmpVolumeReview } from './integrations/omp/reimportOmpVolume';
import { OmpVolumeReimportReview } from './components/OmpVolumeReimportReview';
import { OmpSavedVolumeChoice } from './components/OmpSavedVolumeChoice';
import { validateSavedOmpVolume } from './integrations/omp/savedOmpVolume';
import { inspectOmiContainer } from './services/omiContainerImport';
import { applyOmiContainerImportPlan } from './app/omiContainerImportActions';
import { getCurrentUser, useAuthStore } from './store/authStore';
import {
  clearOjsLaunchPayload,
  readOjsLaunchPayload,
  type OjsLaunchPayload,
} from './integrations/ojs/importOjsLaunch';
import {
  createManuscriptFromOjsLaunch,
} from './integrations/ojs/importOjsLaunchLocalized';
import { createJournalIssueFromOjsHandoff, fetchOjsIssueHandoff, type OjsIssueHandoff } from './integrations/ojs/importOjsIssue';
import { appendNewOjsStudies, compareOjsIssue, isSameOjsIssue, refreshOjsPublicationMatter, type OjsIssueReview } from './integrations/ojs/reimportOjsIssue';
import { OjsIssueReimportReview } from './components/OjsIssueReimportReview';
import { MobileLayout } from './mobile/navigation/MobileLayout';
import { isMobileStudio } from './mobile/platform/platform';
import { connectAndroidDocumentOpening } from './services/androidDocumentOpening';
import { connectWindowsDocumentOpening } from './services/windowsDocumentOpening';
import { exchangeCopy } from './i18n/exchange';
import { ExchangeReportView } from './components/ExchangeReportView';
import { cancelOfficeImportReview, type OfficeImportReceipt } from './services/exchangeSession';
import type { DocumentImportMode } from './model/documentImportMode';
import type { OjsAssignmentLaunchContext } from './services/ojsAssignmentApi';
import {
  isNativeStudio,
  forgetManuscriptFilePath,
  openLocalManuscript,
  saveLocalManuscript,
  saveLocalManuscriptAs,
} from './services/nativeManuscriptFile';

import './styles/auth.css';
import './styles/history.css';
import { tCatalog, useTranslation } from './i18n';

type AuthView = 'login' | 'register';
type ExternalImportState =
  | { status: 'idle'; message?: undefined }
  | { status: 'loading'; message?: undefined }
  | { status: 'error'; message: string }
  | { status: 'issue-review'; review: OjsIssueReview; launch: OjsIssueHandoff; manuscriptId: string }
  | { status: 'volume-choice'; launch: OmpVolumeHandoff; userId: string }
  | { status: 'volume-review'; review: OmpVolumeReview; launch: OmpVolumeHandoff; manuscriptId: string };

type OjsContributors = NonNullable<OjsLaunchPayload['contributors']>;
type AssignmentAwareLaunch = OjsLaunchPayload & {
  actorMode?: 'editor' | 'author' | string | null;
  assignmentContext?: OjsAssignmentLaunchContext | null;
};

const LEGACY_OJS_LAUNCH_STORAGE_KEY = 'omi:ojs-launch';

function hasInitialOjsLaunch(): boolean {
  const url = new URL(window.location.href);
  if (url.searchParams.has('omiOjsLaunch') || url.searchParams.has('omiOjsIssueLaunch')) return true;

  try {
    return window.sessionStorage.getItem(LEGACY_OJS_LAUNCH_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

function hasInitialOmpLaunch(): boolean {
  const params = new URL(window.location.href).searchParams;
  return params.has('omiOmpLaunch') || params.has('omiOmpVolumeLaunch');
}

async function fetchOjsHandoff(token: string): Promise<AssignmentAwareLaunch | null> {
  const response = await fetch(
    `/integrations/ojs/handoff/${encodeURIComponent(token)}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
    },
  );

  if (!response.ok) {
    const body = await response.json().catch(() => null) as
      | { error?: { message?: string } }
      | null;
    throw new Error(
      body?.error?.message || `OJS handoff failed with HTTP ${response.status}.`,
    );
  }

  const launch = await response.json() as AssignmentAwareLaunch;
  if (
    launch.protocol !== 'omi-integration/1' ||
    launch.profile !== 'omi-integration/1/ojs'
  ) {
    throw new Error('The OJS handoff returned an invalid launch payload.');
  }
  return launch;
}

export function App() {
  const [authView, setAuthView] = useState<AuthView>(() =>
    window.location.search === '?register=1' || new URLSearchParams(window.location.search).has('invite')
      ? 'register' : 'login',
  );

  if (new URLSearchParams(window.location.search).get('privacy') === '1') {
    return <PublicPrivacyPage />;
  }

  const authScreen = authView === 'login' ? (
    <LoginPage onShowRegister={() => setAuthView('register')} />
  ) : (
    <RegisterPage onShowLogin={() => {
      if (window.location.search === '?register=1') {
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.hash);
      }
      setAuthView('login');
    }} />
  );

  return (
    <>
      <AuthGate fallback={authScreen}>
        <CollaborationInbox>
          {new URLSearchParams(window.location.search).get('collaborationInvite') ? (
            <CollaborationInvitationGate
              token={new URLSearchParams(window.location.search).get('collaborationInvite')!}
            >
              <StudioApplication />
            </CollaborationInvitationGate>
          ) : <StudioApplication />}
          {new URLSearchParams(window.location.search).get('review') !== '1' ? <SessionStorageConflictNotice /> : null}
        </CollaborationInbox>
      </AuthGate>
      <StudioUpdatePrompt />
    </>
  );
}

function StudioApplication() {
  const { locale } = useTranslation();
  const reviewMode = new URLSearchParams(window.location.search).get('review') === '1';
  const mobileStudio = isMobileStudio();
  const hasOpenDocument = useStudioStore((state) => state.hasOpenDocument);
  const activeManuscriptId = useStudioStore((state) => state.manuscript.id);
  const restoredDesktopSession = useRef(
    !reviewMode ? getRestoredDesktopSession() : null,
  );
  const recoveryStatus = useSyncExternalStore(startupOfficeRecovery.subscribe, startupOfficeRecovery.getSnapshot);
  const [deferredRecovery, setDeferredRecovery] = useState<string | null>(null);
  const recoveryKey = recoveryStatus.status === 'pending' ? recoveryStatus.recordDigest : recoveryStatus.status === 'corrupt' ? recoveryStatus.discardDigest ?? 'corrupt' : recoveryStatus.status;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuUserId = useAuthStore(state => getCurrentUser(state)?.id);
  const [menuRoute, setMenuRoute] = useState<{ route: DirectWorkspaceRoute; tabId: string; manuscriptId: string; userId: string | undefined } | null>(null);
  const [localOpenError, setLocalOpenError] = useState<string | null>(null);
  const [androidDocxReceipt, setAndroidDocxReceipt] = useState<OfficeImportReceipt | null>(null);
  const [androidImportMode, setAndroidImportMode] = useState<DocumentImportMode>('editorial');
  const [androidImportSource, setAndroidImportSource] = useState('');
  const [androidIncludeSource, setAndroidIncludeSource] = useState(false);
  const androidImportBase = useRef(currentOfficeWorkspace());
  const { busy: androidConfirmBusy, cancel: cancelAndroidConfirmation, confirm: confirmAndroidOffice } = useReviewedOfficeConfirmation();
  const beginAndroidDocxImport = useCallback((receipt: OfficeImportReceipt) => {
    cancelAndroidConfirmation();
    androidImportBase.current = currentOfficeWorkspace();
    setAndroidDocxReceipt(receipt);
    setAndroidImportMode('editorial');
    setAndroidImportSource(receipt.plan.fileName);
    setAndroidIncludeSource(false);
    setLocalOpenError(null);
  }, [cancelAndroidConfirmation]);
  const navigateHome = useCallback(() => { setMenuOpen(false); setMenuRoute(null); }, []);
  const [externalImportState, setExternalImportState] = useState<ExternalImportState>(() =>
    !reviewMode && (hasInitialOjsLaunch() || hasInitialOmpLaunch())
      ? { status: 'loading' }
      : { status: 'idle' },
  );
  const [storedOjsContributors, setOjsContributors] = useState<OjsContributors>([]);
  const [storedWorkflowContext, setExternalWorkflowContext] = useState<ExternalWorkflowContext | null>(null);
  const [storedOjsAssignment, setOjsAssignment] = useState<{
    actorMode: 'editor' | 'author';
    context: OjsAssignmentLaunchContext;
  } | null>(null);
  const [storedOmpAuthorAssignment, setOmpAuthorAssignment] = useState<{
    manuscriptId: string;
    context: OmpNativeAuthorContext;
  } | null>(null);
  const [externalHandoffScope, setExternalHandoffScope] = useState<ExternalWorkspaceScope | null>(null);
  const [handoffScope, setHandoffScope] = useState<WorkspaceHandoffScope | null>(null);
  const [documentSessions] = useState(() => createStudioDocumentSessions(restoredDesktopSession.current));
  const sessionSnapshot = useSyncExternalStore(documentSessions.subscribe, documentSessions.getSnapshot);
  const { tabs: desktopTabs, activeTabId: activeDesktopTabId } = sessionSnapshot;
  const handoffMatches = matchesWorkspaceHandoffScope(handoffScope, menuUserId, activeManuscriptId, activeDesktopTabId, hasOpenDocument);
  const handoffActive = handoffMatches && matchesExternalWorkspaceScope(externalHandoffScope, menuUserId, activeManuscriptId, hasOpenDocument);
  const ojsContributors = handoffActive ? storedOjsContributors : [];
  const externalWorkflowContext = handoffActive ? storedWorkflowContext : null;
  const ojsAssignment = handoffActive ? storedOjsAssignment : null;
  const ompAuthorAssignment = handoffActive ? storedOmpAuthorAssignment : null;
  useEffect(() => {
    if (externalHandoffScope && externalHandoffScope.userId !== menuUserId) {
      setExternalHandoffScope(null);
      setHandoffScope(null);
      setOjsContributors([]);
      setExternalWorkflowContext(null);
      setOjsAssignment(null);
      setOmpAuthorAssignment(null);
    }
  }, [externalHandoffScope, menuUserId]);
  // Keep the legacy menu alive during a local document replacement: the
  // document import confirmation and standalone DTP own asynchronous work.
  // Account changes still remount the menu; external panels are scoped below.
  const menuScopeKey = JSON.stringify([menuUserId]);
  const activeMenuRoute = menuOpen && menuRoute?.tabId === activeDesktopTabId
    && menuRoute.manuscriptId === activeManuscriptId && menuRoute.userId === menuUserId ? menuRoute.route : undefined;
  // A direct document-import route must survive its own successful document
  // replacement until the owner closes the menu. Other direct routes lose
  // their scoped request as soon as the document/account changes.
  const retainedDocumentRoute = menuOpen && menuRoute?.route === 'document' && menuRoute.userId === menuUserId;
  useEffect(() => {
    if (!menuOpen || (menuRoute && !activeMenuRoute && !retainedDocumentRoute)) setMenuRoute(null);
  }, [menuOpen, menuRoute, activeMenuRoute, retainedDocumentRoute]);
  useEffect(() => reviewMode ? undefined : documentSessions.connect(), [documentSessions, reviewMode]);
  const activateDesktopTab = documentSessions.activate;
  const closeDesktopTab = documentSessions.close;
  const loadManuscript = useStudioStore((state) => state.loadManuscript);
  useEffect(() => {
    if (!hasOpenDocument) setMenuOpen(false);
  }, [hasOpenDocument]);

  useEffect(() => {
    if (reviewMode) return;
    return connectAndroidDocumentOpening((manuscript) => {
      cancelAndroidConfirmation();
      setAndroidDocxReceipt(null);
      forgetManuscriptFilePath(manuscript.id);
      loadManuscript(manuscript);
      setLocalOpenError(null);
      setMenuOpen(false);
    }, (error) => setLocalOpenError(error instanceof Error ? error.message : String(error)),
    beginAndroidDocxImport);
  }, [loadManuscript, reviewMode, beginAndroidDocxImport, cancelAndroidConfirmation]);

  useEffect(() => {
    if (reviewMode || !menuUserId || hasInitialOjsLaunch() || hasInitialOmpLaunch()
      || externalImportState.status !== 'idle'
      || (deferredRecovery !== recoveryKey && (recoveryStatus.status === 'pending' || recoveryStatus.status === 'corrupt'))) return;
    return connectWindowsDocumentOpening(menuUserId, manuscript => {
      // Do not restore incoming assets over an already open working session.
      if (documentSessions.getSnapshot().tabs.some(tab => tab.manuscriptId === manuscript.id))
        throw new Error('This manuscript already has an open working session. Close that session before reopening the file.');
    }, manuscript => {
      const current = useStudioStore.getState();
      if (current.hasOpenDocument) current.checkpoint('manual');
      // Opening from Explorer grants reading, not automatic source overwrite.
      forgetManuscriptFilePath(manuscript.id);
      loadManuscript(manuscript);
      setLocalOpenError(null);
      setMenuOpen(false);
    }, error => setLocalOpenError(error instanceof Error ? error.message : String(error)));
  }, [menuUserId, reviewMode, documentSessions, loadManuscript, externalImportState.status, deferredRecovery, recoveryKey, recoveryStatus.status]);

  useEffect(() => {
    if (reviewMode) return;
    const onNativeDocx = (event: Event) => {
      const receipt = (event as CustomEvent<OfficeImportReceipt>).detail;
      if (receipt?.plan) beginAndroidDocxImport(receipt);
    };
    window.addEventListener('omi-native-docx-import', onNativeDocx);
    return () => window.removeEventListener('omi-native-docx-import', onNativeDocx);
  }, [beginAndroidDocxImport, reviewMode]);

  // Effect cleanup must not discard a redeemed one-time token. Reuse the
  // request when React replays the effect while its first fetch is pending.
  const ojsHandoffRequests = useRef(new Map<string, Promise<AssignmentAwareLaunch | null>>());
  const issueHandoffRequests = useRef(new Map<string, Promise<OjsIssueHandoff>>());
  const volumeHandoffRequests = useRef(new Map<string, Promise<OmpVolumeHandoff>>());
  const issueImportLocale = useRef(locale);

  useEffect(() => {
    if (reviewMode) {
      setExternalWorkflowContext(null);
      setOjsContributors([]);
      setOjsAssignment(null);
      setOmpAuthorAssignment(null);
      setExternalImportState({ status: 'idle' });
      return;
    }

    let cancelled = false;

    const importLaunch = async () => {
      const url = new URL(window.location.href);
      const volumeToken = url.searchParams.get('omiOmpVolumeLaunch');
      const ompHandoffToken = url.searchParams.get('omiOmpLaunch');
      const ojsHandoffToken = url.searchParams.get('omiOjsLaunch');
      const issueToken = url.searchParams.get('omiOjsIssueLaunch');
      const hasLaunchRequest = Boolean(volumeToken) || Boolean(ompHandoffToken)
        || Boolean(issueToken)
        || Boolean(ojsHandoffToken)
        || hasInitialOjsLaunch();

      if (!hasLaunchRequest) {
        if (!cancelled) setExternalImportState({ status: 'idle' });
        return;
      }

      if (!cancelled) setExternalImportState({ status: 'loading' });
      const launchUserId = getCurrentUser(useAuthStore.getState())?.id;
      const bindExternalHandoff = (manuscriptId: string) => {
        if (!launchUserId || getCurrentUser(useAuthStore.getState())?.id !== launchUserId)
          throw new Error('The active account changed during the external handoff.');
        setExternalHandoffScope({ userId: launchUserId, manuscriptId });
      };

      try {
        const launchUserId = getCurrentUser(useAuthStore.getState())?.id;
        if (!launchUserId) throw new Error('No active account.');
        const assertLaunchAccount = () => {
          if (getCurrentUser(useAuthStore.getState())?.id !== launchUserId) throw new Error('The account changed. Launch the document again.');
        };
        if (volumeToken) {
          if (issueToken || ompHandoffToken || ojsHandoffToken) throw new Error('Conflicting external launch tokens.');
          let request = volumeHandoffRequests.current.get(volumeToken);
          if (!request) {
            request = fetchOmpVolumeHandoff(volumeToken);
            volumeHandoffRequests.current.set(volumeToken, request);
          }
          const launch = await request;
          if (cancelled) return;
          assertLaunchAccount();
          const tabs = documentSessions.getSnapshot().tabs.filter(tab => isSameOmpVolume(tab.manuscript, launch));
          if (tabs.length > 1) throw new Error('Multiple copies of this OMP volume are open.');
          if (tabs.length === 1) documentSessions.activate(tabs[0]!.id);
          const current = useStudioStore.getState();
          const existing = current.hasOpenDocument && isSameOmpVolume(current.manuscript, launch);
          volumeHandoffRequests.current.delete(volumeToken);
          url.searchParams.delete('omiOmpVolumeLaunch');
          window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
          if (existing) {
            const review = compareOmpVolume(current.manuscript, launch);
            setOjsContributors([]);
            setExternalWorkflowContext(null);
            setOjsAssignment(null);
            setOmpAuthorAssignment(null);
            setExternalImportState({ status: 'volume-review', review, launch, manuscriptId: current.manuscript.id });
            return;
          }
          const userId = getCurrentUser(useAuthStore.getState())?.id;
          if (!userId) throw new Error('No active account.');
          setExternalImportState({ status: 'volume-choice', launch, userId });
          return;
        }
        if (issueToken) {
          if (ompHandoffToken || ojsHandoffToken) throw new Error('Conflicting external launch tokens.');
          let request = issueHandoffRequests.current.get(issueToken);
          if (!request) {
            request = fetchOjsIssueHandoff(issueToken);
            issueHandoffRequests.current.set(issueToken, request);
          }
          const launch = await request;
          if (cancelled) return;
          assertLaunchAccount();
          const tabs = documentSessions.getSnapshot().tabs.filter(tab => isSameOjsIssue(tab.manuscript, launch));
          if (tabs.length > 1) throw new Error('Multiple copies of this OJS issue are open. Close the duplicates and launch again.');
          if (tabs.length === 1) documentSessions.activate(tabs[0]!.id);
          const current = useStudioStore.getState();
          const existing = current.hasOpenDocument && isSameOjsIssue(current.manuscript, launch);
          const review = existing ? compareOjsIssue(current.manuscript, launch) : null;
          if (!existing) {
            const manuscript = createJournalIssueFromOjsHandoff(launch, issueImportLocale.current);
            if (current.hasOpenDocument) current.checkpoint('manual');
            clearDocumentClosedState();
            loadManuscript(manuscript);
          }
          setOjsContributors([]);
          setExternalWorkflowContext(null);
          setOjsAssignment(null);
          setOmpAuthorAssignment(null);
          issueHandoffRequests.current.delete(issueToken);
          url.searchParams.delete('omiOjsIssueLaunch');
          window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
          setExternalImportState(review ? { status: 'issue-review', review, launch, manuscriptId: current.manuscript.id } : { status: 'idle' });
          return;
        }
        if (ompHandoffToken) {
          const launch = await fetchOmpHandoff(ompHandoffToken);
          if (cancelled) return;
          assertLaunchAccount();
          const manuscript = createManuscriptFromOmpLaunch(launch);
          if (!manuscript) {
            throw new Error('The OMP monograph could not be initialized.');
          }

          bindExternalHandoff(manuscript.id);
          setOjsContributors([]);
          setExternalWorkflowContext(workflowContextFromHandoff(manuscript.id, 'omp', launch.actorMode));
          setOjsAssignment((launch.actorMode === 'editor' || launch.actorMode === 'author') && launch.assignmentContext?.grant
            ? { actorMode: launch.actorMode, context: { ...launch.assignmentContext, platform: 'omp' } } : null);
          setOmpAuthorAssignment(
            launch.actorMode === 'author' && launch.nativeContext?.actorMode === 'author'
              ? { manuscriptId: manuscript.id, context: launch.nativeContext }
              : null,
          );
          loadManuscript(manuscript);
          setHandoffScope({ userId: launchUserId, manuscriptId: manuscript.id, tabId: documentSessions.getSnapshot().activeTabId });
          url.searchParams.delete('omiOmpLaunch');
          window.history.replaceState(
            null,
            '',
            `${url.pathname}${url.search}${url.hash}`,
          );
          setExternalImportState({ status: 'idle' });
          return;
        }

        let launch: AssignmentAwareLaunch | null = null;
        if (ojsHandoffToken && ojsHandoffToken !== '1') {
          let request = ojsHandoffRequests.current.get(ojsHandoffToken);
          if (!request) {
            request = fetchOjsHandoff(ojsHandoffToken);
            ojsHandoffRequests.current.set(ojsHandoffToken, request);
          }
          launch = await request;
        } else {
          launch = readOjsLaunchPayload() as AssignmentAwareLaunch | null;
        }

        if (cancelled) return;
        assertLaunchAccount();
        if (!launch) {
          throw new Error('The OJS launch payload is unavailable or has expired.');
        }

        const manuscript = createManuscriptFromOjsLaunch(launch, { materializeMissingHeadings: true });
        if (!manuscript) {
          throw new Error('The OJS manuscript could not be imported.');
        }

        bindExternalHandoff(manuscript.id);
        setExternalWorkflowContext(ojsHandoffToken && ojsHandoffToken !== '1'
          ? workflowContextFromHandoff(manuscript.id, 'ojs', launch.actorMode)
          : null);

        setOjsContributors(
          launch.scope?.includes('contributors.read') ? launch.contributors ?? [] : [],
        );
        setOmpAuthorAssignment(null);
        if (
          ojsHandoffToken && ojsHandoffToken !== '1' &&
          (launch.actorMode === 'editor' || launch.actorMode === 'author') &&
          launch.assignmentContext?.grant
        ) {
          setOjsAssignment({
            actorMode: launch.actorMode,
            context: launch.assignmentContext,
          });
        } else {
          setOjsAssignment(null);
        }

        loadManuscript(manuscript);
        setHandoffScope({ userId: launchUserId, manuscriptId: manuscript.id, tabId: documentSessions.getSnapshot().activeTabId });
        clearOjsLaunchPayload();
        if (url.searchParams.has('omiOjsLaunch')) {
          url.searchParams.delete('omiOjsLaunch');
          window.history.replaceState(
            null,
            '',
            `${url.pathname}${url.search}${url.hash}`,
          );
        }
        setExternalImportState({ status: 'idle' });
      } catch (error) {
        console.error('Unable to retrieve or import the external launch payload.', error);
        if (!cancelled) {
          setExternalImportState({
            status: 'error',
            message: error instanceof Error
              ? error.message
              : 'Unable to import the external manuscript.',
          });
        }
      }
    };

    void importLaunch();
    return () => {
      cancelled = true;
    };
  }, [loadManuscript, reviewMode, documentSessions]);

  useEffect(() => {
    if (reviewMode || !isNativeStudio()) return;
    const handleNativeFileShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== 's' && key !== 'o') return;
      event.preventDefault();
      if (key === 'o') {
        void openLocalManuscript().then((result) => {
          if (result) loadManuscript(result.manuscript);
        });
        return;
      }
      if (!useStudioStore.getState().hasOpenDocument) return;
      const manuscript = useStudioStore.getState().manuscript;
      if (event.shiftKey) void saveLocalManuscriptAs(manuscript);
      else void saveLocalManuscript(manuscript);
    };
    window.addEventListener('keydown', handleNativeFileShortcut);
    return () => window.removeEventListener('keydown', handleNativeFileShortcut);
  }, [loadManuscript, reviewMode]);

  if (reviewMode) return <ReviewPortal key={menuUserId} />;

  if (localOpenError) {
    return <main className="auth-page" role="alert">
      <section className="auth-card">
        <h1>{tCatalog("/uncataloguedUi/app/unable-to-load-manuscript-29ad65e")}</h1>
        <p>{localOpenError}</p>
        <button type="button" onClick={() => setLocalOpenError(null)}>OK</button>
      </section>
    </main>;
  }

  if (androidDocxReceipt) {
    return (
      <main className="auth-page" data-android-docx-import="review">
        <ExchangeReportView report={androidDocxReceipt.report} original={androidDocxReceipt.original} />
        {androidDocxReceipt.report.status === 'prepared' ? <ExternalDocumentSourceReview
          locale={locale}
          summary={androidDocxReceipt.plan.title}
          source={androidImportSource}
          importMode={androidImportMode}
          includeSource={androidIncludeSource}
          onImportModeChange={setAndroidImportMode}
          onIncludeSourceChange={setAndroidIncludeSource}
          onSourceChange={setAndroidImportSource}
          busy={androidConfirmBusy}
          cancelWhileBusy
          onCancel={() => { cancelAndroidConfirmation(); cancelOfficeImportReview(androidDocxReceipt); setAndroidDocxReceipt(null); }}
          onConfirm={() => {
            void confirmAndroidOffice(androidDocxReceipt, {
              importDetectedAuthors: androidDocxReceipt.plan.authors.length > 0,
              source: androidImportSource, importMode: androidImportMode, includeSource: androidIncludeSource,
            }, androidImportBase.current, (result) => {
              if (result.status === 'failed') {
                setAndroidDocxReceipt({ ...androidDocxReceipt, report: result.report });
                setLocalOpenError(exchangeCopy(locale)[result.error]);
                return;
              }
              forgetManuscriptFilePath(result.id);
              setMenuOpen(false);
              setAndroidDocxReceipt(null);
            });
          }}
        /> : <button type="button" onClick={() => setAndroidDocxReceipt(null)}>{exchangeCopy(locale).workingClose}</button>}
      </main>
    );
  }

  if (externalImportState.status === 'volume-choice') {
    const { launch, userId } = externalImportState;
    const resetContext = () => {
      setOjsContributors([]);
      setExternalWorkflowContext(null);
      setOjsAssignment(null);
      setOmpAuthorAssignment(null);
    };
    return <OmpSavedVolumeChoice locale={locale}
      onCancel={() => setExternalImportState({ status: 'idle' })}
      onNew={() => {
        try {
          if (getCurrentUser(useAuthStore.getState())?.id !== userId) throw new Error('The account changed.');
          if (documentSessions.getSnapshot().tabs.some(tab => isSameOmpVolume(tab.manuscript, launch)))
            throw new Error('A copy of this OMP volume is already open.');
          const manuscript = createVolumeFromOmpHandoff(launch, issueImportLocale.current);
          const current = useStudioStore.getState();
          if (current.hasOpenDocument) current.checkpoint('manual');
          clearDocumentClosedState();
          resetContext();
          loadManuscript(manuscript);
          setExternalImportState({ status: 'idle' });
        } catch (error) {
          setExternalImportState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      }}
      onRestore={async (bytes, expectedId) => {
        const initial = useStudioStore.getState();
        if (getCurrentUser(useAuthStore.getState())?.id !== userId) throw new Error('The account changed.');
        const plan = await inspectOmiContainer(bytes);
        const open = () => documentSessions.getSnapshot().tabs.map(tab => tab.manuscript);
        const document = validateSavedOmpVolume(plan, launch, open(), expectedId);
        const check = () => {
          const current = useStudioStore.getState();
          if (getCurrentUser(useAuthStore.getState())?.id !== userId ||
              current.manuscript !== initial.manuscript || current.hasOpenDocument !== initial.hasOpenDocument ||
              open().some(item => item.id === document.id || isSameOmpVolume(item, launch)) ||
              (current.hasOpenDocument && (current.manuscript.id === document.id || isSameOmpVolume(current.manuscript, launch))))
            throw new Error('The account or active workspace changed during restore.');
        };
        check();
        // Preserve the outgoing document and reject any intervening workspace changes.
        if (initial.hasOpenDocument) initial.checkpoint('manual');
        const checkpointed = useStudioStore.getState();
        const guard = () => {
          const current = useStudioStore.getState();
          if (getCurrentUser(useAuthStore.getState())?.id !== userId ||
              current.manuscript !== checkpointed.manuscript || current.hasOpenDocument !== checkpointed.hasOpenDocument ||
              open().some(item => item.id === document.id || isSameOmpVolume(item, launch)))
            throw new Error('The account or active workspace changed during restore.');
        };
        await applyOmiContainerImportPlan(plan, guard);
        const current = useStudioStore.getState().manuscript;
        if (current.id !== document.id || getCurrentUser(useAuthStore.getState())?.id !== userId)
          throw new Error('The restored volume is no longer active.');
        resetContext();
        setExternalImportState({ status: 'volume-review', review: compareOmpVolume(current, launch), launch, manuscriptId: current.id });
      }} />;
  }

  if (externalImportState.status === 'volume-review') {
    const { review, launch, manuscriptId } = externalImportState;
    return <OmpVolumeReimportReview review={review} locale={locale}
      onPreview={id => {
        const current = useStudioStore.getState();
        if (!current.hasOpenDocument || current.manuscript.id !== manuscriptId) throw new Error('The active volume changed.');
        return previewOmpChapter(current.manuscript, launch, id);
      }}
      onAcceptChapter={id => {
        try {
          const current = useStudioStore.getState();
          if (!current.hasOpenDocument || current.manuscript.id !== manuscriptId) throw new Error('The active volume changed.');
          current.checkpoint('manual');
          const base = useStudioStore.getState();
          const next = acceptIncomingOmpChapter(base.manuscript, launch, id);
          if (next !== base.manuscript) useStudioStore.setState({ manuscript: next, pendingChangeSet: null });
          setExternalImportState({ status: 'volume-review', review: compareOmpVolume(next, launch), launch, manuscriptId });
        } catch (error) {
          setExternalImportState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      }}
      onKeepChapter={id => {
        try {
          const current = useStudioStore.getState();
          if (!current.hasOpenDocument || current.manuscript.id !== manuscriptId) throw new Error('The active volume changed.');
          current.checkpoint('manual');
          const base = useStudioStore.getState();
          const next = keepLocalOmpChapter(base.manuscript, launch, id);
          if (next !== base.manuscript) useStudioStore.setState({ manuscript: next, pendingChangeSet: null });
          setExternalImportState({ status: 'volume-review', review: compareOmpVolume(next, launch), launch, manuscriptId });
        } catch (error) {
          setExternalImportState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      }}
      onAdd={() => {
        try {
          const current = useStudioStore.getState();
          if (!current.hasOpenDocument || current.manuscript.id !== manuscriptId) throw new Error('The active volume changed.');
          current.checkpoint('manual');
          const base = useStudioStore.getState();
          const next = appendNewOmpChapters(base.manuscript, launch);
          if (next !== base.manuscript) useStudioStore.setState({ manuscript: next, pendingChangeSet: null });
          setExternalImportState({ status: 'idle' });
        } catch (error) {
          setExternalImportState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      }}
      onKeep={() => setExternalImportState({ status: 'idle' })}
      onRefresh={() => {
        try {
          const current = useStudioStore.getState();
          if (!current.hasOpenDocument || current.manuscript.id !== manuscriptId) throw new Error('The active volume changed.');
          current.checkpoint('manual');
          const base = useStudioStore.getState();
          const next = refreshOmpPublicationMatter(base.manuscript, launch);
          if (next !== base.manuscript) useStudioStore.setState({ manuscript: next, pendingChangeSet: null });
          setExternalImportState({ status: 'idle' });
        } catch (error) {
          setExternalImportState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      }} />;
  }
  if (externalImportState.status === 'issue-review') {
    const { review, launch, manuscriptId } = externalImportState;
    return <OjsIssueReimportReview review={review} locale={locale}
      onKeep={() => setExternalImportState({ status: 'idle' })}
      onRefreshMatter={review.issueMetadataChanged ? () => {
        try {
          const current = useStudioStore.getState();
          if (!current.hasOpenDocument || current.manuscript.id !== manuscriptId) throw new Error('The active issue changed. Launch it again from OJS.');
          current.checkpoint('manual');
          const base = useStudioStore.getState();
          const next = refreshOjsPublicationMatter(base.manuscript, launch);
          if (next !== base.manuscript) useStudioStore.setState({ manuscript: next, pendingChangeSet: null });
          setExternalImportState({ status: 'idle' });
        } catch (error) {
          setExternalImportState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      } : undefined}
      onAdd={() => {
        try {
          const current = useStudioStore.getState();
          if (!current.hasOpenDocument || current.manuscript.id !== manuscriptId) throw new Error('The active issue changed. Launch it again from OJS.');
          current.checkpoint('manual');
          const base = useStudioStore.getState();
          const next = appendNewOjsStudies(base.manuscript, launch);
          if (next !== base.manuscript) useStudioStore.setState({ manuscript: next, pendingChangeSet: null });
          setExternalImportState({ status: 'idle' });
        } catch (error) {
          setExternalImportState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      }} />;
  }

  if (externalImportState.status === 'loading') {
    return (
      <main className="auth-page" aria-busy="true" aria-live="polite">
        <section className="auth-card">
          <div className="auth-brand">
            <div className="auth-brand-name">Open Manuscript Studio</div>
            <div className="auth-brand-description">{tCatalog("/uncataloguedUi/app/loading-external-manuscript-fb96d07")}</div>
          </div>
        </section>
      </main>
    );
  }

  if (externalImportState.status === 'error') {
    return (
      <main className="auth-page" aria-live="assertive">
        <section className="auth-card">
          <div className="auth-header">
            <h1>{tCatalog("/uncataloguedUi/app/unable-to-load-manuscript-29ad65e")}</h1>
            <p>{externalImportState.message}</p>
          </div>
        </section>
      </main>
    );
  }


  // Authenticated normal workspace only. Native/PKP launch and review routes
  // retain priority; the recovery guard still prevents stale replacement.
  if (externalImportState.status === 'idle' && deferredRecovery !== recoveryKey
    && (recoveryStatus.status === 'pending' || recoveryStatus.status === 'corrupt')) {
    return <StartupOfficeRecoveryReview key={recoveryKey} status={recoveryStatus} locale={locale}
      onLater={() => setDeferredRecovery(recoveryKey)} onError={setLocalOpenError} />;
  }
  if (!hasOpenDocument) return <ClosedDocumentScreen />;

  if (mobileStudio) {
    return (
      <>
        <SignatureMonitor />
        <ProofreadingController />
        <NoteHoverPreview key={activeDesktopTabId + ':' + activeManuscriptId} />
        <MobileLayout
          activeTabId={activeDesktopTabId}
          menuOpen={menuOpen}
          workflowContext={externalWorkflowContext}
          onOpenMenu={() => setMenuOpen(true)}
          onHome={navigateHome}
          documentTabs={
            <DesktopDocumentTabs
              tabs={desktopTabs}
              activeTabId={activeDesktopTabId}
              onActivate={activateDesktopTab}
              onClose={closeDesktopTab}
            />
          }
        >
          <div className="focus-workspace">
            <EditorPane ojsContributors={ojsContributors} />
          </div>
          <SearchReplaceOverlay />
        </MobileLayout>
        <StudioMenuWithHelp
          key={menuScopeKey}
          open={menuOpen}
          onClose={navigateHome}
          workflowContext={hasOpenDocument ? externalWorkflowContext : null}
          ojsAssignment={ojsAssignment}
          ompAuthorContext={ompAuthorAssignment?.manuscriptId === activeManuscriptId ? ompAuthorAssignment.context : null}
        />
      </>
    );
  }

  return (
    <AppLayout
      onOpenMenu={() => { setMenuRoute(null); setMenuOpen(true); }}
      onOpenLegacyRoute={route => {
        setMenuRoute({ route, tabId: activeDesktopTabId, manuscriptId: activeManuscriptId, userId: menuUserId });
        setMenuOpen(true);
      }}
      hasAssignment={Boolean(ojsAssignment)}
      onHome={navigateHome}
      workflowContext={externalWorkflowContext}
      activeTabId={activeDesktopTabId}
      menuOpen={menuOpen}
    >
      <SignatureMonitor />
      <ProofreadingController />
      <NoteHoverPreview key={activeDesktopTabId + ':' + activeManuscriptId} />
      <DesktopDocumentTabs
        tabs={desktopTabs}
        activeTabId={activeDesktopTabId}
        onActivate={activateDesktopTab}
        onClose={closeDesktopTab}
      />
      <ManuscriptWorkspaceShell menuOpen={menuOpen}><EditorPane ojsContributors={ojsContributors} /></ManuscriptWorkspaceShell>
      <SearchReplaceOverlay />
      <StudioMenuWithHelp
        key={menuScopeKey + ':' + (retainedDocumentRoute ? 'document' : activeMenuRoute ?? 'legacy-menu')}
        initialRoute={activeMenuRoute}
        open={menuOpen}
        onClose={navigateHome}
        workflowContext={hasOpenDocument ? externalWorkflowContext : null}
        ojsAssignment={ojsAssignment}
        ompAuthorContext={ompAuthorAssignment?.manuscriptId === activeManuscriptId ? ompAuthorAssignment.context : null}
      />
    </AppLayout>
  );
}
