import { sharedRefreshPending } from './code/sharedResults';
import { registerResultsOwner } from './code/beforePublication';
import { interpolateCatalogTranslation } from '../i18n/catalogTranslation';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { translateCatalog } from '../i18n/translate';
import { FileUp, Plus } from 'lucide-react';
import {
  Fragment,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import type { JSONContent } from '@tiptap/core';
import { createTextProjectionCache } from '../model/derivedMemoryCache';
import * as Y from 'yjs';
import { HocuspocusProvider } from '@hocuspocus/provider';

import { acceptCurrentCollaborationContent } from '../app/collaborationAcceptanceActions';
import { stageContinuousDocumentChange } from '../app/continuousDocumentActions';
import { stageInsertTopLevelSection } from '../app/sectionActions';
import { importOmiDocumentAsStudy } from '../app/studyImportActions';
import { useStudioStore } from '../app/useStudioStore';
import {
  registerDeferredBlockEditorActivator,
  requestBlockEditorFocus,
} from '../editor/blockFocusRegistry';
import {
  buildContinuousManuscriptDocument,
  projectContinuousManuscriptDocument,
  sectionsShareIdentity,
} from '../editor/continuousManuscriptDocument';
import {
  announceRenderedManuscriptChange,
  findRenderedSectionElement,
} from '../editor/renderedManuscriptNavigation';
import {
  estimateDeferredStudyHeight,
  shouldProgressivelyMountStudyEditors,
} from '../editor/progressiveStudyMounting';
import { useTranslation, tCatalog } from '../i18n';
import { getCollaborationPanelCopy } from '../i18n/collaborationPanel';
import { projectCopy } from '../i18n/project';
import { useAuthStore, getCurrentUser } from '../store/authStore';
import { listCloudConnections, uploadCloudBackup, type CloudConnection } from '../services/cloudStorageApi';
import { buildOmiContainer, OMI_CONTAINER_VERSION } from '../services/omiContainer';
import {
  collectStudyNoteOverview,
  resolveCurrentStudy,
} from '../model/currentStudyNotes';
import { buildSectionNumberMap } from '../model/sectionNumbering';
import { getDocumentStructureProfile } from '../model/documentProfile';
import { encodeInitialCollaborationState } from '../editor/collaborationDocument';
import { collaborationTransportMessage, type CollaborationTransportPhase } from '../editor/collaborationTransportFeedback';
import { registerCollaborativeAuthoring, registerExplicitAcceptanceOwner } from '../editor/publicationEditorActivity';
import { SharedPublicationLayout } from './SharedPublicationLayout';
import { CollaborationChat } from './CollaborationChat';
import {
  createCollaborationDocument,
  collaborationWebSocketUrl,
  getCollaborationAccess,
  getCollaborationTicket,
  inviteCollaborationMember,
  isCollaborationEnabled,
  publishSharedManuscriptPackage,
  type CollaborationAccess,
} from '../services/collaborationApi';
import type { ProofingSelection } from '../model/proofing';
import {
  getParentSectionId,
  partitionManuscriptStudies,
  replaceManuscriptStudySections,
  type ManuscriptStudy,
} from '../model/sectionStructure';
import { BlockEditor } from './BlockEditor';
import { AuthoringWorkspaceContext } from '../workspace/authoringWorkspaceContext';
import { readCollaborationAcceptanceEvidence } from '../editor/collaborationSessionEvidence';
import type { CollaborationAcceptanceContext } from '../editor/collaborationAcceptance';
import { isExplicitNonMembership } from '../workspace/publicationWorkspaceGate';
import { useSharedStudySurfaceState } from '../workspace/sharedStudySurfaceContext';
import { ContributorEditor } from './ContributorEditor';
import { CurrentStudyNotesFooter } from './CurrentStudyNotesFooter';

interface CollaborationSession {
  document: Y.Doc;
  scope: string;
  explicitAcceptance: boolean;
  mayRefreshResults: () => boolean;
  readAcceptanceEvidence: () => Omit<CollaborationAcceptanceContext, 'manuscript' | 'pendingChangeSet'> | null;
  editable: boolean;
  provider: HocuspocusProvider;
  user: { name: string; color: string };
}

interface StudyEditorProps {
  suspended?: boolean;
  parked?: boolean;
  study: ManuscriptStudy;
  sectionNumbers: ReadonlyMap<string, string>;
  manuscriptLanguage: string;
  ariaLabel: string;
  documentWide?: boolean;
  shareStudySurface?: boolean;
  showContributors?: boolean;
  contributorTitle: string;
  contributorDescription: string;
  collaboration?: CollaborationSession | null;
  collaborationPending?: boolean;
}

interface ProgressiveStudyEditorProps extends StudyEditorProps {
  defer: boolean;
  selected: boolean;
  title: string;
  deferredLabel: string;
}

function StudyEditor({
  study,
  sectionNumbers,
  manuscriptLanguage,
  ariaLabel,
  documentWide = false,
  shareStudySurface = false,
  showContributors = false,
  contributorTitle,
  contributorDescription,
  collaboration,
  collaborationPending = false,
  suspended = false,
  parked = false,
}: StudyEditorProps) {
  const manuscriptId = useStudioStore(state => state.manuscript.id);
  const documentBlockId = documentWide ? `omi-study-document-${manuscriptId}` : `omi-study-${study.rootSectionId}`;
  const shared = useSharedStudySurfaceState();
  const projection = !collaboration && (documentWide || shareStudySurface)
    ? shared.projections.get(documentBlockId)?.configuration ?? null : null;
  // A live Yjs editor remains a canonical synchronization bridge while hidden.
  const suspendUpdates = parked || (suspended && !collaboration && !projection);
  const localProjectionRef = useRef<{
    sections: ReadonlyArray<ManuscriptStudy['sections'][number]>;
    content: string;
  } | null>(null);
  const serializedDocument = useMemo(() => {
    if (suspendUpdates) return '';
    const localProjection = localProjectionRef.current;
    if (
      localProjection
      && sectionsShareIdentity(study.sections, localProjection.sections)
    ) {
      return localProjection.content;
    }

    return JSON.stringify(
      buildContinuousManuscriptDocument(study.sections, sectionNumbers),
    );
  }, [sectionNumbers, study.sections, suspendUpdates]);

  const [projectionCache] = useState(() => createTextProjectionCache<JSONContent>());
  const updateDocument = useCallback((_documentId: string, content: string, snapshot?: JSONContent) => {
    if (collaboration?.explicitAcceptance) return;
    let parsed: JSONContent;
    try {
      parsed = snapshot ?? JSON.parse(content) as JSONContent;
    } catch {
      return;
    }

    const currentManuscript = useStudioStore.getState().manuscript;
    if (currentManuscript.id !== manuscriptId || collaborationPending) return;
    const currentSections = currentManuscript.sections;
    const currentStudy = documentWide
      ? { rootSectionId: study.rootSectionId, sections: currentSections }
      : partitionManuscriptStudies(currentSections).find(
          (candidate) => candidate.rootSectionId === study.rootSectionId,
        );
    if (!currentStudy) return;

    const projectedStudy = projectContinuousManuscriptDocument(
      parsed,
      currentStudy.sections,
      { textContentCache: snapshot ? projectionCache : undefined },
    );
    if (sectionsShareIdentity(currentStudy.sections, projectedStudy)) return;
    // The store update below is synchronous. Remember the exact projected
    // section objects so the resulting React render can reuse Tiptap's own
    // serialized document instead of rebuilding and stringifying the complete
    // study after every local keystroke.
    localProjectionRef.current = {
      sections: projectedStudy,
      content,
    };
    stageContinuousDocumentChange(documentWide
      ? projectedStudy
      : replaceManuscriptStudySections(
          currentSections,
          study.rootSectionId,
          projectedStudy,
        ));
  }, [documentWide, study.rootSectionId, projectionCache, manuscriptId, collaborationPending, collaboration]);

  const handleProofingSelection = useCallback(
    (selection: ProofingSelection | null) =>
      useStudioStore.getState().setProofingSelection(selection),
    [],
  );

  const contributionCount = useStudioStore.getState().manuscript.contributions
    .filter((contribution) => contribution.targetId === study.rootSectionId)
    .length;

  return (
    <section
      className="omi-study-editor"
      data-study-id={study.rootSectionId}
      aria-label={ariaLabel}
    >
      {showContributors ? (
        <details className="omi-study-contributors">
          <summary>{contributorTitle} <span>{contributionCount}</span></summary>
          <ContributorEditor
            targetId={study.rootSectionId}
            title={contributorTitle}
            description={contributorDescription}
            className="omi-study-contributor-editor"
          />
        </details>
      ) : null}
      <BlockEditor
        key={collaboration ? `collaboration:${collaboration.document.guid}` : `local:${manuscriptId}`}
        parkSharedSurface={parked}
        shareDocumentSurface={(documentWide || shareStudySurface) && !collaboration && !collaborationPending}
        sharedStudyRootSectionId={documentWide ? undefined : study.rootSectionId}
        blockId={documentBlockId}
        blockType="manuscript"
        content={serializedDocument}
        suspendExternalUpdates={suspendUpdates}
        editable={!collaborationPending && (collaboration?.editable ?? projection?.editable ?? true)}
        onUpdate={updateDocument}
        manuscriptLanguage={manuscriptLanguage}
        className="omi-continuous-document-editor"
        continuous
        proofingMode="editor"
        onProofingSelection={handleProofingSelection}
        collaboration={collaboration ? {
          explicitAcceptance: collaboration.explicitAcceptance,
          fragment: collaboration.document.getXmlFragment(study.rootSectionId),
          provider: collaboration.provider,
          user: collaboration.user,
        } : undefined}
      />
    </section>
  );
}

function ProgressiveStudyEditor({
  defer,
  selected,
  title,
  deferredLabel,
  study,
  ...editorProps
}: ProgressiveStudyEditorProps) {
  const hostRef = useRef<HTMLElement>(null);
  const studyRef = useRef(study);
  const [mounted, setMounted] = useState(!defer || selected);
  const activatedRef = useRef(!defer || selected);
  if (!editorProps.parked && (!defer || selected || mounted)) activatedRef.current = true;
  const active = activatedRef.current;
  const placeholderHeight = useMemo(
    () => estimateDeferredStudyHeight(study),
    [study],
  );
  studyRef.current = study;

  useEffect(() => {
    if (active || editorProps.parked) return;
    return registerDeferredBlockEditorActivator((blockId) => {
      const containsBlock = studyRef.current.sections.some((section) =>
        section.blocks.some((block) => block.id === blockId),
      );
      if (!containsBlock) return false;
      setMounted(true);
      return true;
    });
  }, [active, editorProps.parked]);

  useEffect(() => {
    if (active || editorProps.parked) return;
    const host = hostRef.current;
    if (!host || typeof IntersectionObserver === 'undefined') {
      setMounted(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setMounted(true);
        observer.disconnect();
      },
      { rootMargin: '1800px 0px' },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, [active, editorProps.parked]);

  useEffect(() => {
    if (active) announceRenderedManuscriptChange();
  }, [active, editorProps.parked]);

  if (active) {
    return (
      <StudyEditor
        {...editorProps}
        study={study}
      />
    );
  }

  return (
    <section
      ref={hostRef}
      className="omi-study-editor omi-study-editor--deferred"
      data-study-id={study.rootSectionId}
      data-section-id={study.rootSectionId}
      data-progressive-study-placeholder="true"
      style={{ minHeight: `${placeholderHeight}px` }}
      aria-label={editorProps.ariaLabel}
    >
      <div className="omi-study-editor__deferred-label">
        <strong>{title}</strong>
        <span>{deferredLabel}</span>
      </div>
    </section>
  );
}

export function ContinuousManuscriptEditor({ suspended = false }: { suspended?: boolean }) {
  const { locale } = useTranslation();
  const collaborationCopy = getCollaborationPanelCopy(locale);
  const copy = getStudyEditorCopy(locale);
  const currentUser = useAuthStore(getCurrentUser);
  const manuscript = useStudioStore((state) => state.manuscript);
  const selectedSectionId = useStudioStore(
    (state) => state.selectedSectionId,
  );
  const currentStudyNotesVisible = useStudioStore(
    (state) => state.currentStudyNotesVisible,
  );
  const structure = getDocumentStructureProfile(manuscript);
  const studies = useMemo(() => {
    if (structure.kind !== 'volume' && manuscript.sections.length > 0) {
      return [{
        rootSectionId: manuscript.sections[0]!.id,
        sections: manuscript.sections,
      }];
    }
    return partitionManuscriptStudies(manuscript.sections);
  }, [manuscript.sections, structure.kind]);
  const currentStudy = useMemo(
    () => currentStudyNotesVisible
      ? resolveCurrentStudy(manuscript, selectedSectionId)
      : null,
    [currentStudyNotesVisible, manuscript, selectedSectionId],
  );
  const currentStudyNoteOverview = useMemo(
    () => currentStudyNotesVisible && currentStudy
      ? collectStudyNoteOverview(manuscript, currentStudy)
      : null,
    [
      currentStudy,
      currentStudyNotesVisible,
      manuscript,
    ],
  );
  const importInputRef = useRef<HTMLInputElement>(null);
  const [importStatus, setImportStatus] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const sectionNumberCacheRef = useRef<{
    signature: string;
    style: typeof manuscript.sectionNumberingStyle;
    numbers: Map<string, string>;
  } | null>(null);
  const sectionNumberingSignature = manuscript.sections.map((section) =>
    [
      section.id,
      getParentSectionId(section) ?? '',
      section.title,
    ].join('\u0000'),
  ).join('\u0001');
  if (
    !sectionNumberCacheRef.current
    || sectionNumberCacheRef.current.signature !== sectionNumberingSignature
    || sectionNumberCacheRef.current.style !== manuscript.sectionNumberingStyle
  ) {
    sectionNumberCacheRef.current = {
      signature: sectionNumberingSignature,
      style: manuscript.sectionNumberingStyle,
      numbers: buildSectionNumberMap(
        manuscript.sections,
        manuscript.sectionNumberingStyle,
      ),
    };
  }
  const sectionNumbers = sectionNumberCacheRef.current.numbers;
  const progressiveStudyMounting = useMemo(
    () => structure.kind === 'volume'
      && shouldProgressivelyMountStudyEditors(studies),
    [structure.kind, studies],
  );
  const [collaborationEnabled, setCollaborationEnabled] = useState(false);
  const [collaborationCapability, setCollaborationCapability] = useState<'pending' | 'enabled' | 'disabled' | 'unknown'>('pending');
  const [collaborationRefresh, setCollaborationRefresh] = useState(0);
  const workspace = useContext(AuthoringWorkspaceContext);
  const collaborationTabId = workspace?.documentIdentity.tabId ?? '';
  const activeCollaborationScope = useRef('');
  const collaborationScope = JSON.stringify([currentUser?.id ?? null, collaborationTabId, manuscript.id, collaborationRefresh]);
  useLayoutEffect(() => {
    activeCollaborationScope.current = collaborationScope;
    return () => { activeCollaborationScope.current = ''; };
  }, [collaborationScope]);
  const [collaborationProbe, setCollaborationProbe] = useState<{ scope: string; kind: 'local' | 'shared' | 'blocked' } | null>(null);
  const [collaborationAccess, setCollaborationAccess] = useState<CollaborationAccess | null>(null);
  const [sessionSnapshot, setCollaborationSession] = useState<CollaborationSession | null>(null);
  const collaborationSession = sessionSnapshot?.scope === collaborationScope ? sessionSnapshot : null;
  const collaborationPending = Boolean(collaborationEnabled && currentUser && (collaborationProbe?.scope !== collaborationScope || collaborationProbe.kind !== 'local') && !collaborationSession);
  const [explicitAcceptanceRequested] = useState(() => {
    try { return window.sessionStorage.getItem('omi.experimental.explicitCollaborationAcceptance') === 'true'; }
    catch { return false; }
  });
  const explicitMutationLock = explicitAcceptanceRequested && collaborationCapability !== 'disabled' && Boolean(currentUser)
    && (collaborationProbe?.scope !== collaborationScope || collaborationProbe.kind !== 'local');
  useLayoutEffect(() => explicitMutationLock
    ? registerExplicitAcceptanceOwner(manuscript.id) : undefined,
    [explicitMutationLock, manuscript.id]);
  const collaborativeOwner = Boolean(collaborationPending || collaborationSession || collaborationAccess?.members.some(member => member.userId === currentUser?.id));
  useLayoutEffect(() => collaborativeOwner ? registerCollaborativeAuthoring() : undefined, [collaborativeOwner]);
  const [volumeEditing, setVolumeEditing] = useState<{ scope: string; active: boolean } | null>(null);
  const allowWholeVolume = structure.kind === 'volume' && studies.length > 1 && workspace?.publicationAvailable
    && !workspace.publicationReader && !collaborativeOwner && !explicitMutationLock;
  useEffect(() => {
    if (!allowWholeVolume || volumeEditing?.scope !== collaborationScope) setVolumeEditing(null);
  }, [allowWholeVolume, collaborationScope, volumeEditing?.scope]);
  const volumeOpened = allowWholeVolume && volumeEditing?.scope === collaborationScope;
  const wholeVolume = Boolean(volumeOpened && volumeEditing?.active);
  const volumeLabel = translateCatalog(locale, "/interface/uiLabels/continuousManuscriptEditor.edit-across-contributions-2b07593");
  const [collaborationStatus, setCollaborationStatus] = useState('');
  const [transportFeedback, setTransportFeedback] = useState<{ scope: string; phase: CollaborationTransportPhase } | null>(null);
  const transportPhase = transportFeedback?.scope === collaborationScope ? transportFeedback.phase : null;
  const resultRoots = JSON.stringify(studies.map(study => study.rootSectionId));
  useLayoutEffect(() => {
    if (explicitMutationLock || workspace?.publicationReader) return;
    if (!collaborativeOwner) return registerResultsOwner(manuscript.id);
    if (collaborationProbe?.scope !== collaborationScope || collaborationProbe.kind !== 'shared' ||
        !currentUser || !collaborationSession || collaborationSession.explicitAcceptance) return;
    return registerResultsOwner(manuscript.id, {
      actor: currentUser.profile.fullName?.trim() || currentUser.id,
      document: collaborationSession.document, provider: collaborationSession.provider,
      roots: JSON.parse(resultRoots) as string[],
      mayWrite: () => collaborationSession.editable && transportPhase === 'synchronized' && collaborationSession.mayRefreshResults(),
    });
  }, [collaborativeOwner, explicitMutationLock, workspace?.publicationReader, manuscript.id,
    collaborationScope, collaborationSession, collaborationProbe, transportPhase, resultRoots, currentUser]);
  const acceptanceInFlight = useRef(false);
  const [acceptanceBusy, setAcceptanceBusy] = useState(false);
  const [acceptanceResult, setAcceptanceResult] = useState<{ scope: string; success: boolean } | null>(null);
  const pendingAcceptanceChanges = useStudioStore(state => Boolean(state.pendingChangeSet));
  const acceptanceCopy = getCatalogSurface(locale, 'interface', 'continuousManuscriptEditorAcceptanceCopy') ?? (locale === 'hu'
    ? { action: 'Szinkronizált szöveg elfogadása', success: 'A szinkronizált szöveg helyben elfogadva.', failure: 'Az elfogadás nem lehetséges. Ellenőrizze a kapcsolatot, a jogosultságot és a függő módosításokat.', hint: 'Kísérleti mód: csak a támogatott szövegváltozások helyi elfogadása; nem közzététel.' }
    : locale === 'de'
      ? { action: 'Synchronisierten Text übernehmen', success: 'Synchronisierter Text lokal übernommen.', failure: 'Übernahme nicht möglich. Verbindung, Berechtigung und ausstehende Änderungen prüfen.', hint: 'Experimentell: nur lokale Übernahme unterstützter Textänderungen; keine Veröffentlichung.' }
      : { action: 'Accept synchronized text', success: 'Synchronized text accepted locally.', failure: 'Acceptance unavailable. Check connection, permissions and pending changes.', hint: 'Experimental: local acceptance of supported text changes only; not publication.' });
  const acceptSynchronizedText = async () => {
    const session = collaborationSession;
    if (!session?.explicitAcceptance || acceptanceInFlight.current || suspended) return;
    if (useStudioStore.getState().pendingChangeSet || !session.readAcceptanceEvidence()) {
      setAcceptanceResult({ scope: session.scope, success: false });
      return;
    }
    acceptanceInFlight.current = true;
    setAcceptanceBusy(true);
    setAcceptanceResult(null);
    try {
      const success = await acceptCurrentCollaborationContent(session.readAcceptanceEvidence, true, structure.kind !== 'volume');
      if (activeCollaborationScope.current === session.scope) setAcceptanceResult({ scope: session.scope, success });
    } catch {
      if (activeCollaborationScope.current === session.scope) setAcceptanceResult({ scope: session.scope, success: false });
    } finally {
      acceptanceInFlight.current = false;
      setAcceptanceBusy(false);
    }
  };
  const [invitationEmail, setInvitationEmail] = useState('');
  const [invitationAgentId, setInvitationAgentId] = useState('');
  const [cloudDestinations, setCloudDestinations] = useState<CloudConnection[]>([]);
  const [selectedCloudDestination, setSelectedCloudDestination] = useState('');
  const [collaborationBusy, setCollaborationBusy] = useState(false);


  useEffect(() => {
    const requestInvitation = (event: Event) => {
      const email = (event as CustomEvent<{ email?: string }>).detail?.email?.trim();
      const agentId = (event as CustomEvent<{ agentId?: string }>).detail?.agentId;
      if (!email) return;
      setInvitationEmail(email);
      setInvitationAgentId(agentId ?? '');
      setCollaborationStatus('');
      void listCloudConnections().then((connections) => {
        const connected = connections.filter((connection) => connection.status === 'connected');
        setCloudDestinations(connected);
        setSelectedCloudDestination(connected[0]?.id ?? '');
      }).catch(() => setCloudDestinations([]));
    };
    window.addEventListener('omi:request-author-invitation', requestInvitation);
    return () => window.removeEventListener('omi:request-author-invitation', requestInvitation);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void isCollaborationEnabled()
      .then((enabled) => { if (!cancelled) { setCollaborationEnabled(enabled); setCollaborationCapability(enabled ? 'enabled' : 'disabled'); } })
      .catch(() => { if (!cancelled) { setCollaborationEnabled(false); setCollaborationCapability('unknown'); } });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const refreshMembership = () => setCollaborationRefresh((value) => value + 1);
    window.addEventListener('omi:collaboration-access-changed', refreshMembership);
    return () => window.removeEventListener('omi:collaboration-access-changed', refreshMembership);
  }, []);

  useEffect(() => {
    setCollaborationAccess(null);
    setCollaborationSession(null);
    setCollaborationStatus('');
    setCollaborationProbe(null);
    if (!collaborationEnabled || !currentUser) return;
    let cancelled = false;
    let owned: CollaborationSession | undefined;
    let connectionDeadline: ReturnType<typeof setTimeout> | undefined;
    const scope = collaborationScope;
    const current = () => !cancelled && activeCollaborationScope.current === scope && useStudioStore.getState().manuscript.id === manuscript.id
      && getCurrentUser(useAuthStore.getState())?.id === currentUser.id;
    const reportTransport = (phase: CollaborationTransportPhase) => {
      if (current()) setTransportFeedback({ scope, phase });
    };
    const stopDeadline = () => { clearTimeout(connectionDeadline); };
    const startDeadline = () => {
      stopDeadline();
      connectionDeadline = setTimeout(() => reportTransport('slow'), 15000);
    };
    void getCollaborationAccess(manuscript.id).then(async (access) => {
      if (!current()) return;
      setCollaborationAccess(access);
      const member = access.members.find(item => item.userId === currentUser.id);
      if (!member) { setCollaborationProbe({ scope, kind: 'local' }); return; }
      setCollaborationProbe({ scope, kind: 'shared' });
      reportTransport('connecting');
      startDeadline();
      const ticket = await getCollaborationTicket(manuscript.id);
      if (!current()) return;
      const document = new Y.Doc();
      let latestTicket = ticket;
      let authenticated = false;
      const lockSession = () => {
        if (!current() || !owned) return;
        const document = owned.document;
        setCollaborationSession(previous => previous?.document === document && previous.editable
          ? { ...previous, editable: false } : previous);
      };
      const acceptSync = () => {
        if (!current() || !owned || !authenticated || !owned.provider.synced) return;
        setCollaborationSession({ ...owned, editable: !owned.explicitAcceptance && latestTicket.role !== 'VIEWER' });
        stopDeadline();
        reportTransport('synchronized');
      };
      try {
        const provider = new HocuspocusProvider({
          url: collaborationWebSocketUrl(ticket.webSocketPath),
          name: manuscript.id,
          document,
          token: async () => {
            if (!current()) throw new Error('Collaboration session expired.');
            const fresh = await getCollaborationTicket(manuscript.id);
            if (!current()) throw new Error('Collaboration session expired.');
            latestTicket = fresh;
            authenticated = false;
            reportTransport('connecting');
            startDeadline();
            return fresh.token;
          },
          onAuthenticated: () => {
            authenticated = true;
            reportTransport('synchronizing');
            startDeadline();
            acceptSync();
          },
          onAuthenticationFailed: () => {
            authenticated = false;
            stopDeadline();
            lockSession();
            reportTransport('denied');
          },
          onClose: () => {
            if (!current() || !owned) return;
            authenticated = false;
            stopDeadline();
            reportTransport('disconnected');
            // A Hocuspocus document can close while its WebSocket stays open
            // (server shutdown or access change). This provider owns a dedicated
            // socket. Closing it triggers the normal fresh ticket + Yjs handshake.
            const socket = owned.provider.configuration.websocketProvider.webSocket;
            if (socket?.readyState === WebSocket.OPEN) {
              lockSession();
              socket.close();
            }
          },
          onDisconnect: () => {
            authenticated = false;
            stopDeadline();
            reportTransport('disconnected');
          },
          onSynced: ({ state }) => { if (state) acceptSync(); },
        });
        // Keep the new path opt-in and read-only until its acceptance UI and
        // semantic editing commands are coordinated. Existing sessions retain
        // their legacy behavior; never silently strand edits in a hidden CRDT.
        const explicitAcceptance = explicitAcceptanceRequested;
        owned = { document, provider, scope, explicitAcceptance, editable: !explicitAcceptance && member.role !== 'VIEWER',
          mayRefreshResults: () => current() && !explicitAcceptance && authenticated &&
            latestTicket.documentId === manuscript.id && Date.parse(latestTicket.expiresAt) > Date.now() &&
            (latestTicket.role === 'OWNER' || latestTicket.role === 'EDITOR' || latestTicket.role === 'AUTHOR'),
          readAcceptanceEvidence: () => current() && latestTicket.documentId === manuscript.id
            ? readCollaborationAcceptanceEvidence({ accountId: currentUser.id, tabId: collaborationTabId,
                manuscriptId: manuscript.id, document, synchronized: provider.synced, authenticated,
                role: latestTicket.role, expiresAt: Date.parse(latestTicket.expiresAt) },
                { accountId: currentUser.id, tabId: collaborationTabId, manuscriptId: manuscript.id }) : null,
          user: { name: currentUser.profile.fullName || currentUser.email, color: collaborationColor(currentUser.id) } };
        acceptSync();
      } catch (error) {
        document.destroy();
        throw error;
      }
    }).catch(error => {
      if (!current()) return;
      stopDeadline();
      reportTransport('unavailable');
      // Only a definitive non-membership response to the access probe can
      // permit local editing. Ticket failures must retain the shared lock.
      setCollaborationProbe(previous => previous?.scope === scope && previous.kind === 'shared'
        ? previous : { scope, kind: isExplicitNonMembership(error) ? 'local' : 'blocked' });
    });
    return () => { cancelled = true; stopDeadline(); owned?.provider.destroy(); owned?.document.destroy(); };
  }, [collaborationEnabled, collaborationRefresh, currentUser, manuscript.id, collaborationScope, collaborationTabId, explicitAcceptanceRequested]);

  useEffect(() => {
    if (!currentUser || collaborationSession?.explicitAcceptance || !collaborationSession?.editable || collaborationProbe?.scope !== collaborationScope || !collaborationAccess?.members.some((member) => member.userId === currentUser.id)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const current = useStudioStore.getState().manuscript;
          const packaged = await buildOmiContainer(current);
          if (cancelled || current.id !== manuscript.id || useStudioStore.getState().manuscript !== current || !packaged.validForExport) return;
          if (sharedRefreshPending(collaborationSession)) return;
          await publishSharedManuscriptPackage({
            documentId: current.id,
            packageVersion: OMI_CONTAINER_VERSION,
            bytes: packaged.bytes,
          });
        } catch (error) {
          if (!cancelled) setCollaborationStatus(error instanceof Error ? error.message : String(error));
        }
      })();
    }, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [collaborationAccess, currentUser, manuscript.headRevisionId, manuscript.id, collaborationSession, collaborationProbe, collaborationScope]);

  const saveAndInviteCollaborator = async () => {
    const email = invitationEmail.trim();
    const connection = cloudDestinations.find((candidate) => candidate.id === selectedCloudDestination);
    if (!email || !connection) return;
    setCollaborationBusy(true);
    setCollaborationStatus('');
    try {
      useStudioStore.getState().checkpoint('manual');
      const current = useStudioStore.getState().manuscript;
      const packaged = await buildOmiContainer(current);
      if (!packaged.validForExport) {
        throw new Error(packaged.diagnostics.filter((item) => item.severity === 'error').map((item) => item.message).join(' ')
          || 'The OMI package did not pass validation.');
      }
      await uploadCloudBackup({
        manuscriptId: current.id,
        title: current.title,
        connectionId: connection.id,
        packageVersion: OMI_CONTAINER_VERSION,
        bytes: packaged.bytes,
      });

      let access = await getCollaborationAccess(current.id).catch(() => null);
      if (!access) {
        try {
          await createCollaborationDocument({
            documentId: current.id,
            title: current.title || 'Untitled manuscript',
            initialState: encodeInitialCollaborationState(studies, sectionNumbers),
          });
        } catch (error) {
          access = await getCollaborationAccess(current.id).catch(() => null);
          if (!access) throw error;
        }
        access ??= await getCollaborationAccess(current.id);
      }
      await publishSharedManuscriptPackage({
        documentId: current.id,
        packageVersion: OMI_CONTAINER_VERSION,
        bytes: packaged.bytes,
      });
      const emailSent = await inviteCollaborationMember(current.id, email, 'AUTHOR');
      setCollaborationAccess(await getCollaborationAccess(manuscript.id));
      setInvitationEmail('');
      if (invitationAgentId) {
        window.dispatchEvent(new CustomEvent('omi:author-invitation-sent', { detail: { agentId: invitationAgentId } }));
      }
      setInvitationAgentId('');
      setCloudDestinations([]);
      setCollaborationStatus(emailSent
        ? collaborationCopy.invitationSent
        : collaborationCopy.invitationEmailFailed);
      window.dispatchEvent(new Event('omi:collaboration-access-changed'));
    } catch (error) {
      setCollaborationStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setCollaborationBusy(false);
    }
  };

  const insertStudy = () => {
    if (explicitMutationLock) return;
    const sectionId = stageInsertTopLevelSection();
    if (!sectionId) return;

    const inserted = useStudioStore
      .getState()
      .manuscript.sections.find((section) => section.id === sectionId);
    const firstBlockId = inserted?.blocks[0]?.id;
    if (firstBlockId) requestBlockEditorFocus(firstBlockId, 'start');

    window.setTimeout(() => {
      findRenderedSectionElement(sectionId)?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }, 0);
  };

  const importStudy = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || explicitMutationLock) return;
    setImportBusy(true);
    setImportStatus('');
    try {
      const imported = await importOmiDocumentAsStudy(file);
      const root = useStudioStore.getState().manuscript.sections.find(
        (section) => section.id === imported.rootSectionId,
      );
      const firstBlockId = root?.blocks[0]?.id;
      if (firstBlockId) requestBlockEditorFocus(firstBlockId, 'start');
      window.setTimeout(() => {
        findRenderedSectionElement(imported.rootSectionId)?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }, 0);
      setImportStatus(copy.imported(imported.title));
    } catch (error) {
      setImportStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setImportBusy(false);
      event.target.value = '';
    }
  };

  return (
    <>
      {collaborationAccess?.members.some((member) => member.userId === currentUser?.id) ? (
        <details className="omi-collaboration-chat-disclosure">
          <summary>{tCatalog("/uncataloguedUi/components-collaborationchat/document-chat-88aa5ac")}</summary>
          <CollaborationChat documentId={manuscript.id} locale={locale} />
        </details>
      ) : null}
      {workspace?.sharedLayoutVisible && !suspended && collaborationSession?.editable && transportPhase === 'synchronized'
        && collaborationAccess?.members.some(m => m.userId === currentUser?.id && (m.role === 'OWNER' || m.role === 'EDITOR')) ? (
        <SharedPublicationLayout key={collaborationScope} documentId={manuscript.id} locale={locale}
          owner={collaborationAccess.members.some(m => m.userId === currentUser?.id && m.role === 'OWNER')} />
      ) : null}
      {transportPhase && collaborationProbe?.scope === collaborationScope && collaborationProbe.kind !== 'local' && !suspended ? (
        <p className="omi-collaboration-status" role="status" aria-live="polite" data-collaboration-transport-phase={transportPhase}>
          {collaborationTransportMessage(transportPhase, locale)}
        </p>
      ) : null}
      {collaborationSession?.explicitAcceptance && !suspended ? (
        <div className="omi-collaboration-status" aria-busy={acceptanceBusy}>
          <p>{acceptanceCopy.hint}</p>
          <button type="button" disabled={acceptanceBusy || pendingAcceptanceChanges}
            onClick={() => void acceptSynchronizedText()}>{acceptanceCopy.action}</button>
          {acceptanceResult?.scope === collaborationScope ? (
            <p role="status" aria-live="polite">{acceptanceResult.success ? acceptanceCopy.success : acceptanceCopy.failure}</p>
          ) : null}
        </div>
      ) : null}
      {invitationEmail ? (
        <div className="omi-collaboration-save-dialog" role="dialog" aria-modal="true" aria-labelledby="omi-collaboration-save-title">
          <div className="omi-collaboration-save-dialog__card">
            <h2 id="omi-collaboration-save-title">{tCatalog("/uncataloguedUi/components-continuousmanuscripteditor/save-to-cloud-for-shared-editing-53bdfe0")}</h2>
            <p>{tCatalog("/uncataloguedUi/components-continuousmanuscripteditor/studio-will-automatically-invite-email-after-saving-th-2061bd0", { email: invitationEmail })}</p>
            {cloudDestinations.length ? (
              <label>
                <span>{tCatalog("/uncataloguedUi/components-continuousmanuscripteditor/cloud-storage-52fa5e7")}</span>
                <select value={selectedCloudDestination} onChange={(event) => setSelectedCloudDestination(event.target.value)}>
                  {cloudDestinations.map((connection) => <option key={connection.id} value={connection.id}>{connection.displayName}</option>)}
                </select>
              </label>
            ) : <p role="alert">{tCatalog("/uncataloguedUi/components-continuousmanuscripteditor/no-cloud-storage-is-connected-connect-one-in-settings--3befaa1")}</p>}
            <div className="omi-collaboration-invite__actions">
              <button type="button" onClick={() => void saveAndInviteCollaborator()} disabled={collaborationBusy || !selectedCloudDestination}>
                {collaborationBusy
                  ? (translateCatalog(locale, "/interface/uiLabels/continuousManuscriptEditor.saving-56a2285"))
                  : (tCatalog("/uncataloguedUi/components-continuousmanuscripteditor/save-and-continue-3b033f4"))}
              </button>
              <button type="button" className="secondary" onClick={() => { setInvitationEmail(''); setInvitationAgentId(''); setCloudDestinations([]); }} disabled={collaborationBusy}>
                {translateCatalog(locale, "/interface/uiLabels/continuousManuscriptEditor.cancel-77dfd21")}
              </button>
            </div>
            {collaborationStatus ? <p role="status" aria-live="polite">{collaborationStatus}</p> : null}
          </div>
        </div>
      ) : null}
      {collaborationStatus && !invitationEmail ? (
        <p className="omi-collaboration-status" role="status" aria-live="polite">{collaborationStatus}</p>
      ) : null}
      {allowWholeVolume && !suspended ? (
        <button type="button" className="omi-add-study" aria-pressed={wholeVolume}
          onClick={() => setVolumeEditing({ scope: collaborationScope, active: !wholeVolume })}>
          {volumeLabel}
        </button>
      ) : null}
      {volumeOpened && studies[0] ? (
        <div hidden={!wholeVolume} inert={!wholeVolume} data-whole-volume-editor="true">
          <StudyEditor key={collaborationScope} documentWide parked={!wholeVolume} suspended={suspended}
            study={{ rootSectionId: studies[0].rootSectionId, sections: manuscript.sections }}
            manuscriptLanguage={manuscript.locale} sectionNumbers={sectionNumbers}
            ariaLabel={volumeLabel} contributorTitle={copy.contributorTitle} contributorDescription={copy.contributorDescription}/>
        </div>
      ) : null}
      <div hidden={wholeVolume} inert={wholeVolume} style={wholeVolume ? undefined : { display: 'contents' }}>
      {studies.map((study) => {
        const root = study.sections.find(
          (section) => section.id === study.rootSectionId,
        );
        const title = root?.title.trim() || copy.untitled;
        const showNotes = currentStudyNotesVisible
          && currentStudy?.rootSectionId === study.rootSectionId;
        return (
          <Fragment key={structure.kind !== 'volume' ? manuscript.id : study.rootSectionId}>
            <ProgressiveStudyEditor
              parked={wholeVolume}
              suspended={suspended}
              study={study}
              sectionNumbers={sectionNumbers}
              manuscriptLanguage={manuscript.locale}
              ariaLabel={structure.kind === 'project' ? projectCopy(locale).project + ' · ' + manuscript.title : `${copy.study}: ${title}`}
              defer={progressiveStudyMounting}
              selected={study.sections.some(
                (section) => section.id === selectedSectionId,
              )}
              title={title}
              deferredLabel={copy.deferredStudy(
                study.sections.length,
                study.sections.reduce(
                  (total, section) => total + section.blocks.length,
                  0,
                ),
              )}
              documentWide={structure.kind !== 'volume'}
              shareStudySurface={structure.kind === 'volume' && (structure.volumeKind === 'monograph' || studies.length > 1)}
              showContributors={
                structure.kind === 'volume'
                && structure.volumeKind === 'edited-volume'
              }
              contributorTitle={copy.contributorTitle}
              contributorDescription={copy.contributorDescription}
              collaboration={collaborationProbe?.scope === collaborationScope ? collaborationSession : null}
              collaborationPending={collaborationPending || (explicitMutationLock && !collaborationSession) || (collaborationEnabled && collaborationProbe?.scope !== collaborationScope)}
            />
            {showNotes && currentStudyNoteOverview ? (
              <CurrentStudyNotesFooter
                study={study}
                notes={currentStudyNoteOverview.notes}
                numberByNoteId={currentStudyNoteOverview.numberByNoteId}
              />
            ) : null}
          </Fragment>
        );
      })}

      </div>

      {structure.kind === 'volume' && !explicitMutationLock ? (
        <div className="omi-add-study-row">
          <div className="omi-add-study-actions">
            <button type="button" className="omi-add-study" onClick={insertStudy}>
              <Plus size={17} aria-hidden="true" />
              {structure.volumeKind === 'monograph' ? copy.addChapter : copy.addStudy}
            </button>
            <input
              ref={importInputRef}
              type="file"
              hidden
              accept=".omi,.omi.json,.json,application/json,application/vnd.openmanuscript+json,application/vnd.openmanuscript.omi+zip,application/zip"
              onChange={(event) => void importStudy(event)}
            />
            <button
              type="button"
              className="omi-add-study omi-import-study"
              disabled={importBusy}
              onClick={() => importInputRef.current?.click()}
            >
              <FileUp size={17} aria-hidden="true" />
              {importBusy ? copy.importing : copy.importStudy}
            </button>
          </div>
          <span>{structure.volumeKind === 'monograph' ? copy.addChapterHint : copy.addStudyHint}</span>
          {importStatus ? <span role="status" aria-live="polite">{importStatus}</span> : null}
        </div>
      ) : null}
    </>
  );
}

function collaborationColor(identity: string): string {
  let hash = 0;
  for (let index = 0; index < identity.length; index += 1) {
    hash = (hash * 31 + identity.charCodeAt(index)) | 0;
  }
  const palette = ['#2563eb', '#7c3aed', '#c2410c', '#15803d', '#be185d', '#0f766e'];
  return palette[Math.abs(hash) % palette.length]!;
}

function getStudyEditorCopy(locale: string): {
  study: string;
  untitled: string;
  addStudy: string;
  addChapter: string;
  addStudyHint: string;
  addChapterHint: string;
  importStudy: string;
  importing: string;
  imported: (title: string) => string;
  contributorTitle: string;
  contributorDescription: string;
  deferredStudy: (sections: number, blocks: number) => string;
} {
  const catalogCopy = getCatalogSurface(locale, 'interface', 'studyEditor');
  if (catalogCopy) {
    return {
      ...catalogCopy,
      imported: (title: string) => interpolateCatalogTranslation(catalogCopy.imported, { title }),
      deferredStudy: (sections: number, blocks: number) => interpolateCatalogTranslation(catalogCopy.deferredStudy, { sections, blocks }),
    };
  }

  if (locale === 'hu') {
    return {
      study: 'Tanulmány szerkesztője',
      untitled: 'Névtelen tanulmány',
      addStudy: 'Új tanulmány',
      addChapter: 'Új fejezet',
      addStudyHint: 'Külön szerkesztő nyílik a kötet új tanulmányához.',
      addChapterHint: 'Külön szerkesztő nyílik a monográfia új fejezetéhez.',
      importStudy: 'OMI-dokumentum importálása',
      importing: 'OMI importálása…',
      imported: (title) => `A(z) „${title}” tanulmány külön szerkesztőben megnyílt.`,
      contributorTitle: 'Tanulmány szerzői',
      contributorDescription: 'A tanulmányhoz tartozó szerzők és szerepek; az importált OMI-adatok itt szerkeszthetők.',
      deferredStudy: (sections, blocks) => `${sections} szakasz, ${blocks} blokk — betöltés görgetéskor vagy navigáláskor`,
    };
  }
  if (locale === 'de') {
    return {
      study: 'Beitragseditor',
      untitled: 'Unbenannter Beitrag',
      addStudy: 'Neuer Beitrag',
      addChapter: 'Neues Kapitel',
      addStudyHint: 'Öffnet einen eigenen Editor für einen neuen Bandbeitrag.',
      addChapterHint: 'Öffnet einen eigenen Editor für ein neues Kapitel der Monografie.',
      importStudy: 'OMI-Dokument importieren',
      importing: 'OMI wird importiert…',
      imported: (title) => `„${title}“ wurde in einem eigenen Editor geöffnet.`,
      contributorTitle: 'Autorinnen und Autoren des Beitrags',
      contributorDescription: 'Beitragsbezogene Autorinnen, Autoren und Rollen; importierte OMI-Daten können hier bearbeitet werden.',
      deferredStudy: (sections, blocks) => `${sections} Abschnitte, ${blocks} Blöcke — Laden beim Scrollen oder Navigieren`,
    };
  }
  return {
    study: 'Study editor',
    untitled: 'Untitled study',
    addStudy: 'New study',
    addChapter: 'New chapter',
    addStudyHint: 'Opens a separate editor for a new contribution to the volume.',
    addChapterHint: 'Opens a separate editor for a new monograph chapter.',
    importStudy: 'Import OMI document',
    importing: 'Importing OMI…',
    imported: (title) => `“${title}” opened in its own study editor.`,
    contributorTitle: 'Study authors',
    contributorDescription: 'Authors and roles attached to this study; imported OMI identities remain editable here.',
    deferredStudy: (sections, blocks) => `${sections} sections, ${blocks} blocks — loads on scroll or navigation`,
  };
}
