import { FileText, X } from 'lucide-react';

import { useEffect, useRef, useState } from 'react';
import { saveBeforeClose } from '../app/saveBeforeClose';
import { documentTabCloseCopy } from '../i18n/documentTabClose';
import { useTranslation } from '../i18n';

export type DesktopDocumentTabId = string;

export interface DesktopDocumentTabItem {
  id: DesktopDocumentTabId;
  manuscriptId: string;
  title: string;
}

interface DesktopDocumentTabsProps {
  tabs: DesktopDocumentTabItem[];
  activeTabId: DesktopDocumentTabId;
  onActivate: (tabId: DesktopDocumentTabId) => void;
  onClose: (tabId: DesktopDocumentTabId) => Promise<void>;
}

export function DesktopDocumentTabs({
  tabs,
  activeTabId,
  onActivate,
  onClose,
}: DesktopDocumentTabsProps) {
  const { t } = useTranslation();
  const closeLabel = t('common.close');
  const [closing, setClosing] = useState<string | null>(null);
  const target = tabs.find(tab => tab.id === closing);

  return (
    <nav className="desktop-document-tabs" aria-label={t('navigation.documents')}>
      <div className="desktop-document-tabs__track" role="tablist">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              className={`desktop-document-tab${active ? ' desktop-document-tab--active' : ''}`}
              role="presentation"
            >
              <button
                type="button"
                className="desktop-document-tab__main"
                role="tab"
                aria-selected={active}
                title={tab.title}
                onClick={() => onActivate(tab.id)}
              >
                <FileText size={15} aria-hidden="true" />
                <span>{tab.title}</span>
              </button>
              <button
                type="button"
                className="desktop-document-tab__close"
                aria-label={`${closeLabel}: ${tab.title}`}
                title={closeLabel}
                onClick={() => setClosing(tab.id)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      {target && <CloseTabDialog key={target.id} tab={target}
        activate={() => onActivate(target.id)}
        cancel={() => setClosing(null)}
        close={async () => { await onClose(target.id); setClosing(null); }} />}
    </nav>
  );
}

function CloseTabDialog({ tab, activate, cancel, close }: {
  tab: DesktopDocumentTabItem;
  activate: () => void;
  cancel: () => void;
  close: () => Promise<void>;
}) {
  const { t, locale } = useTranslation();
  const copy = documentTabCloseCopy(locale);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [download, setDownload] = useState<{ isCurrent: () => boolean } | null>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      // A background tab must checkpoint and save its own working state.
      activate();
      const result = await saveBeforeClose(tab.manuscriptId);
      if (result.status === 'cancelled') return;
      if (!result.isCurrent()) { setFailed(true); return; }
      if (result.status === 'download') setDownload(result);
      else await close();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setFailed(true);
    } finally { setBusy(false); }
  };

  return (
    <dialog ref={dialog} className="document-close-dialog" aria-labelledby="document-close-question"
      aria-describedby="document-close-title" onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}>
      <h2 id="document-close-question">{download ? t('common.close') : copy.question}</h2>
      <p id="document-close-title" dir="auto">{tab.title}</p>
      {download && <p role="status">{copy.download}</p>}
      {failed && <p role="alert">{copy.failed}</p>}
      <div className="document-close-actions">
        <button type="button" className="studio-menu-secondary-action" onClick={cancel} disabled={busy}>{t('common.cancel')}</button>
        {!download && <button type="button" className="studio-menu-secondary-action" disabled={busy}
          onClick={() => void close()}>{copy.discard}</button>}
        <button type="button" className="studio-menu-primary-action" disabled={busy} onClick={() => {
          if (!download) void save();
          else if (download.isCurrent()) void close();
          else { setDownload(null); setFailed(true); }
        }}>{busy ? t('common.loading') : download ? t('common.close') : t('common.save')}</button>
      </div>
    </dialog>
  );
}
