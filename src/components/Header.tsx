import { useEffect, useState } from 'react';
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

import { useStudioStore } from '../app/useStudioStore';
import { useFormattingStore } from '../editor/useFormattingEditor';
import { getCurrentStudyNotesCopy } from '../i18n/currentStudyNotes';
import { getHeaderSupplementalCopy } from '../i18n/headerSupplementalTranslations';
import { getStudioMenuSupplementalCopy } from '../i18n/studioMenuSupplementalTranslations';
import { useTranslation } from '../i18n';
import {
  countStudyNotes,
  resolveCurrentStudy,
} from '../model/currentStudyNotes';
import { DesktopDocumentOutline } from './DesktopDocumentOutline';
import { HeaderNoteInsertButton } from './HeaderNoteInsertButton';
import { HeaderInsertMenu } from './HeaderInsertMenu';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { HeaderFormattingButton, HeaderFormattingPanel } from './HeaderFormattingPanel';
import { ProofingPanel } from './ProofingPanel';
import {
  getCloseSearchLabel,
  subscribeSearchOverlayState,
  toggleSearchOverlay,
} from './searchOverlayEvents';

interface HeaderProps {
  onOpenMenu: () => void;
  onHome: () => void;
}

export function Header({ onOpenMenu, onHome }: HeaderProps) {
  const { t, locale } = useTranslation();
  const formattingOpen = useFormattingStore((state) => state.open);
  const headerCopy = getHeaderSupplementalCopy(locale);
  const menuCopy = getStudioMenuSupplementalCopy(locale);
  const currentNotesCopy = getCurrentStudyNotesCopy(locale);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [outlineHost, setOutlineHost] = useState<HTMLElement | null>(null);
  const manuscript = useStudioStore((state) => state.manuscript);
  const pending = useStudioStore((state) => state.pendingChangeSet);
  const selectedId = useStudioStore((state) => state.selectedSectionId);
  const currentStudyNotesVisible = useStudioStore(
    (state) => state.currentStudyNotesVisible,
  );
  const toggleCurrentStudyNotes = useStudioStore(
    (state) => state.toggleCurrentStudyNotes,
  );
  const proofingPanelOpen = useStudioStore((state) => state.proofingPanelOpen);
  const toggleProofingPanel = useStudioStore((state) => state.toggleProofingPanel);
  const closeProofingPanel = useStudioStore((state) => state.closeProofingPanel);
  const outlineLabel = outlineOpen ? headerCopy.hideOutline : headerCopy.showOutline;
  const currentStudy = resolveCurrentStudy(manuscript, selectedId);
  const currentStudyNoteCount = currentStudy
    ? countStudyNotes(manuscript, currentStudy)
    : 0;
  const notesLabel = currentStudyNotesVisible
    ? currentNotesCopy.hide
    : currentNotesCopy.show;
  const proofingLabel = locale === 'hu'
    ? 'Korrektúra és változáskövetés'
    : locale === 'de'
      ? 'Korrektur und Änderungsverfolgung'
      : 'Proofing and tracked changes';

  useEffect(() => {
    const host = document.querySelector<HTMLElement>('.focus-workspace');
    setOutlineHost(host);
    if (!host) return;

    host.classList.toggle('focus-workspace--outline', outlineOpen);
    host.classList.toggle('focus-workspace--proofing', proofingPanelOpen);
    return () => {
      host.classList.remove('focus-workspace--outline');
      host.classList.remove('focus-workspace--proofing');
    };
  }, [outlineOpen, proofingPanelOpen]);

  useEffect(() => subscribeSearchOverlayState(setSearchOpen), []);

  const searchLabel = searchOpen
    ? getCloseSearchLabel(locale)
    : headerCopy.search;

  return (
    <>
      <header className="app-header focus-header">
        <div className="focus-header-top-row">
          <button
            type="button"
            className="focus-menu-button focus-primary-menu-button"
            onClick={onOpenMenu}
            aria-label={t('studio.menu')}
            title={t('studio.menu')}
          >
            <Menu size={19} aria-hidden="true" />
          </button>

          <WorkspaceSwitcher active={proofingPanelOpen ? 'proofreading' : 'manuscript'}
            available={['manuscript', 'proofreading']}
            onSelect={mode => {
              // The existing tab/session owns proofingPanelOpen. Do not mount
              // a second editor or apply a stored mode to another document.
              if (mode === 'proofreading') {
                setOutlineOpen(false);
                if (!useStudioStore.getState().proofingPanelOpen) toggleProofingPanel();
              } else if (mode === 'manuscript') {
                if (useStudioStore.getState().proofingPanelOpen) closeProofingPanel();
              }
            }} />

          <button
            type="button"
            className="focus-brand-lockup focus-brand-home"
            onClick={() => {
              setOutlineOpen(false);
              closeProofingPanel();
              if (searchOpen) toggleSearchOverlay();
              onHome();
            }}
            aria-label={menuCopy.home}
            title={menuCopy.home}
            data-app-home-navigation="true"
          >
            <img
              className="focus-brand-mark"
              src="/studio-icon.svg"
              width="34"
              height="34"
              alt=""
            />
            <span className="focus-brand-copy">
              <span className="focus-brand-initiative">Open Manuscript Initiative</span>
              <strong>Studio</strong>
            </span>
          </button>

          <div className="focus-header-secondary-row">
            <div className="focus-header-tools">
              <HeaderNoteInsertButton />
              <button
                type="button"
                className="focus-menu-button focus-outline-button"
                onClick={() => {
                  closeProofingPanel();
                  setOutlineOpen((current) => !current);
                }}
                aria-label={outlineLabel}
                title={outlineLabel}
                aria-pressed={outlineOpen}
              >
                {outlineOpen ? (
                  <PanelLeftClose size={18} aria-hidden="true" />
                ) : (
                  <PanelLeftOpen size={18} aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                className={`focus-menu-button focus-proofing-button${proofingPanelOpen ? ' is-active' : ''}`}
                onClick={() => {
                  setOutlineOpen(false);
                  toggleProofingPanel();
                }}
                aria-label={proofingLabel}
                title={proofingLabel}
                aria-pressed={proofingPanelOpen}
                aria-expanded={proofingPanelOpen}
                aria-controls="omi-proofing-panel"
              >
                <FileCheck2 size={18} aria-hidden="true" />
              </button>

              <button
                type="button"
                className={`focus-menu-button focus-current-notes-button${currentStudyNotesVisible ? ' is-active' : ''}`}
                onClick={toggleCurrentStudyNotes}
                aria-label={notesLabel}
                title={notesLabel}
                aria-pressed={currentStudyNotesVisible}
                aria-expanded={currentStudyNotesVisible}
                aria-controls="omi-current-study-notes"
              >
                <StickyNote size={18} aria-hidden="true" />
                <span className="focus-current-notes-button__count" aria-hidden="true">
                  {currentStudyNoteCount}
                </span>
              </button>

              <button
                type="button"
                className={`focus-menu-button focus-search-button${searchOpen ? ' is-active' : ''}`}
                onClick={toggleSearchOverlay}
                aria-label={searchLabel}
                title={searchLabel}
                aria-pressed={searchOpen}
                aria-expanded={searchOpen}
                aria-controls="omi-search-replace"
              >
                {searchOpen ? (
                  <X size={18} aria-hidden="true" />
                ) : (
                  <Search size={18} aria-hidden="true" />
                )}
              </button>
              <HeaderFormattingButton />
            </div>

            <div className="focus-header-primary-action">
              <HeaderInsertMenu />
            </div>

            <div className="focus-header-actions">
              <div className={`focus-save-state${pending ? ' focus-save-state--pending' : ''}`} role="status" aria-label={pending ? t('studio.pending') : t('studio.saved')}>
                {pending ? (
                  <Clock3 size={15} aria-hidden="true" />
                ) : (
                  <CheckCircle2 size={15} aria-hidden="true" />
                )}
                <span>{pending ? t('studio.pending') : t('studio.saved')}</span>
              </div>
            </div>
          </div>
        </div>
        {formattingOpen ? <HeaderFormattingPanel manuscriptLanguage={manuscript.locale} /> : null}
      </header>

      {outlineOpen && outlineHost
        ? createPortal(
            <DesktopDocumentOutline onClose={() => setOutlineOpen(false)} />,
            outlineHost,
          )
        : null}

      {proofingPanelOpen && outlineHost
        ? createPortal(
            <ProofingPanel onClose={closeProofingPanel} />,
            outlineHost,
          )
        : null}

    </>
  );
}
