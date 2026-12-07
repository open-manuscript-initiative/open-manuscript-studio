import { translateCatalog } from '../../i18n/translate';
import { getCatalogSurface } from '../../i18n/catalogSurface';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Clock3,
  FileCheck2,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  StickyNote,
  X,
} from 'lucide-react';

import { DesktopDocumentOutline } from '../../components/DesktopDocumentOutline';
import { ProofingPanel } from '../../components/ProofingPanel';
import { useStudioStore } from '../../app/useStudioStore';
import { countStudyNotes, resolveCurrentStudy } from '../../model/currentStudyNotes';
import { getCurrentStudyNotesCopy } from '../../i18n/currentStudyNotes';
import { getHeaderSupplementalCopy } from '../../i18n/headerSupplementalTranslations';
import { Footer } from '../../components/Footer';
import { HeaderNoteInsertButton } from '../../components/HeaderNoteInsertButton';
import { HeaderInsertMenu } from '../../components/HeaderInsertMenu';
import { HeaderFormattingButton, HeaderFormattingPanel } from '../../components/HeaderFormattingPanel';
import { useFormattingStore } from '../../editor/useFormattingEditor';
import {
  getCloseSearchLabel,
  subscribeSearchOverlayState,
  toggleSearchOverlay,
} from '../../components/searchOverlayEvents';
import { getStudioMenuSupplementalCopy } from '../../i18n/studioMenuSupplementalTranslations';
import { useTranslation } from '../../i18n';
import { getCurrentUser, useAuthStore } from '../../store/authStore';
import { resolveWorkflowRole, isWorkflowTaskVisible, type ExternalWorkflowContext } from '../../model/workflowRole';
import { WorkspaceSwitcher } from '../../components/WorkspaceSwitcher';
import { PublicationReaderWorkspace } from '../../components/PublicationReaderWorkspace';
import { publicationSurface } from '../../workspace/publicationSurface';
import '../styles/mobile.css';

interface MobileLayoutProps {
  children: ReactNode;
  documentTabs?: ReactNode;
  onOpenMenu: () => void;
  onHome: () => void;
  activeTabId?: string;
  menuOpen?: boolean;
  workflowContext?: ExternalWorkflowContext | null;
}

const searchLabels: Record<string, string> = {
  de: 'Suchen',
  en: 'Search',
  hu: 'Keresés',
};

export function MobileLayout({ children, documentTabs, onOpenMenu, onHome, activeTabId, menuOpen = false, workflowContext }: MobileLayoutProps) {
  const { t, locale } = useTranslation();
  const formattingOpen = useFormattingStore((state) => state.open);
  const menuCopy = getStudioMenuSupplementalCopy(locale);
  const headerCopy = getHeaderSupplementalCopy(locale);
  const notesCopy = getCurrentStudyNotesCopy(locale);
  const manuscript = useStudioStore((state) => state.manuscript);
  const hasOpenDocument = useStudioStore(state => state.hasOpenDocument);
  const user = useAuthStore(getCurrentUser);
  const role = resolveWorkflowRole(user?.preferences.workflowRole, workflowContext, manuscript.id);
  const readerAvailable = publicationSurface({ hasUser: Boolean(user), hasOpenDocument,
    taskVisible: isWorkflowTaskVisible(role.role, 'publication-editor'), presentationDevice: true,
    viewportPreview: true, collaborativeOwner: false }) === 'reader';
  const scopeKey = JSON.stringify([user?.id ?? null, activeTabId ?? null, manuscript.id]);
  const [readerKey, setReaderKey] = useState<string | null>(null);
  const readerActive = readerAvailable && readerKey === scopeKey && !menuOpen;
  useEffect(() => { setReaderKey(null); }, [scopeKey]);
  useEffect(() => { if (!readerAvailable || menuOpen) setReaderKey(null); }, [readerAvailable, menuOpen]);
  const selectedSectionId = useStudioStore((state) => state.selectedSectionId);
  const pendingChanges = useStudioStore((state) => state.pendingChangeSet);
  const notesVisible = useStudioStore((state) => state.currentStudyNotesVisible);
  const toggleNotes = useStudioStore((state) => state.toggleCurrentStudyNotes);
  const proofingOpen = useStudioStore((state) => state.proofingPanelOpen);
  const toggleProofing = useStudioStore((state) => state.toggleProofingPanel);
  const closeProofing = useStudioStore((state) => state.closeProofingPanel);
  const [searchOpen, setSearchOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [outlineHost, setOutlineHost] = useState<HTMLElement | null>(null);
  const searchButtonText = getCatalogSurface(locale, 'interface', 'mobileLayoutSearchLabels') ?? searchLabels[locale] ?? searchLabels.en;
  const searchLabel = searchOpen
    ? getCloseSearchLabel(locale)
    : searchButtonText;
  const study = resolveCurrentStudy(manuscript, selectedSectionId);
  const noteCount = study ? countStudyNotes(manuscript, study) : 0;
  const noteLabel = notesVisible ? notesCopy.hide : notesCopy.show;
  const outlineLabel = outlineOpen ? headerCopy.hideOutline : headerCopy.showOutline;
  const proofingLabel = translateCatalog(locale, "/interface/uiLabels/mobileLayout.proofing-and-tracked-changes-2e2b048");

  useEffect(() => subscribeSearchOverlayState(setSearchOpen), []);
  useEffect(() => {
    const host = document.querySelector<HTMLElement>('.mobile-workspace .focus-workspace');
    setOutlineHost(host);
    if (!host) return;
    host.classList.toggle('focus-workspace--outline', outlineOpen);
    host.classList.toggle('focus-workspace--proofing', proofingOpen);
    return () => {
      host.classList.remove('focus-workspace--outline');
      host.classList.remove('focus-workspace--proofing');
    };
  }, [outlineOpen, proofingOpen]);

  return (
    <div className={`mobile-shell${documentTabs ? ' mobile-shell--document-tabs' : ''}`} data-publication-reader-active={String(readerActive)}>
      <div className="mobile-editor-tools">
      <header className="mobile-header">
        <button
          type="button"
          className="mobile-icon-button"
          onClick={() => { setReaderKey(null); onOpenMenu(); }}
          aria-label={t('studio.menu')}
        >
          <Menu size={22} aria-hidden="true" />
        </button>

        <WorkspaceSwitcher active={readerActive ? 'publication' : proofingOpen ? 'proofreading' : 'manuscript'}
          available={readerAvailable ? ['manuscript', 'proofreading', 'publication'] : ['manuscript', 'proofreading']}
          unavailableReason={translateCatalog(locale, "/interface/uiLabels/mobileLayout.not-available-in-this-session-8427ce1")}
          onSelect={mode => {
            setOutlineOpen(false);
            if (mode === 'publication') {
              if (!readerAvailable) return;
              closeProofing();
              if (searchOpen) toggleSearchOverlay();
              setReaderKey(scopeKey);
              return;
            }
            setReaderKey(null);
            if (mode === 'proofreading' && !useStudioStore.getState().proofingPanelOpen) toggleProofing();
            if (mode === 'manuscript') closeProofing();
          }} />

        <button
          type="button"
          className="mobile-header-title mobile-header-home"
          onClick={() => {
            setReaderKey(null);
            setOutlineOpen(false);
            closeProofing();
            if (searchOpen) toggleSearchOverlay();
            onHome();
          }}
          aria-label={menuCopy.home}
          title={menuCopy.home}
          data-app-home-navigation="true"
        >
          <img src="/studio-icon.svg" width="28" height="28" alt="" aria-hidden="true" />
          <span>Open Manuscript Studio</span>
        </button>

        <div className="mobile-action-bar">
          <HeaderNoteInsertButton className="mobile-action-button mobile-icon-action" />
          <button
            type="button"
            className="mobile-action-button mobile-icon-action"
            onClick={() => {
              closeProofing();
              setOutlineOpen((current) => !current);
            }}
            aria-label={outlineLabel}
            title={outlineLabel}
            aria-pressed={outlineOpen}
          >
            {outlineOpen ? <PanelLeftClose size={18} aria-hidden="true" /> : <PanelLeftOpen size={18} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className={`mobile-action-button mobile-icon-action${proofingOpen ? ' is-active' : ''}`}
            onClick={() => {
              setOutlineOpen(false);
              toggleProofing();
            }}
            aria-label={proofingLabel}
            title={proofingLabel}
            aria-pressed={proofingOpen}
            aria-expanded={proofingOpen}
            aria-controls="omi-proofing-panel"
          >
            <FileCheck2 size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`mobile-action-button mobile-icon-action${notesVisible ? ' is-active' : ''}`}
            onClick={toggleNotes}
            aria-label={noteLabel}
            title={noteLabel}
            aria-pressed={notesVisible}
          >
            <StickyNote size={18} aria-hidden="true" />
            <span className="mobile-notes-count" aria-hidden="true">{noteCount}</span>
          </button>
          <button
            type="button"
            className={`mobile-action-button${searchOpen ? ' is-active' : ''}`}
            onClick={toggleSearchOverlay}
            aria-label={searchLabel}
            aria-pressed={searchOpen}
            aria-expanded={searchOpen}
            aria-controls="omi-search-replace"
          >
            {searchOpen ? (
              <X size={18} aria-hidden="true" />
            ) : (
              <Search size={18} aria-hidden="true" />
            )}
            <span>{searchButtonText}</span>
          </button>
          <HeaderFormattingButton className="mobile-action-button mobile-icon-action" />
          <div className="mobile-insert-action">
            <HeaderInsertMenu />
          </div>
          <div className={`mobile-save-state${pendingChanges ? ' mobile-save-state--pending' : ''}`}
            role="status" aria-label={pendingChanges ? t('studio.pending') : t('studio.saved')}
            title={pendingChanges ? t('studio.pending') : t('studio.saved')}>
            {pendingChanges ? <Clock3 size={18} aria-hidden="true" /> : <CheckCircle2 size={18} aria-hidden="true" />}
          </div>
        </div>
      </header>
        {formattingOpen && !readerActive ? <HeaderFormattingPanel manuscriptLanguage={manuscript.locale} /> : null}
        </div>

      {documentTabs ? (
        <div className="mobile-document-tab-strip">{documentTabs}</div>
      ) : null}

      <main className="mobile-workspace">
        <div className="mobile-authoring-surface" hidden={readerActive} inert={readerActive || undefined}>{children}</div>
        {readerActive ? <PublicationReaderWorkspace key={scopeKey} /> : null}
        <Footer />
      </main>
      {!readerActive && !menuOpen && outlineOpen && outlineHost
        ? createPortal(<DesktopDocumentOutline onClose={() => setOutlineOpen(false)} />, outlineHost)
        : null}
      {!readerActive && !menuOpen && proofingOpen && outlineHost
        ? createPortal(<ProofingPanel onClose={closeProofing} />, outlineHost)
        : null}
    </div>
  );
}
