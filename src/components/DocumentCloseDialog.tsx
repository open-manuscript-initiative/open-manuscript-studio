import { useEffect, useRef, useState } from 'react';
import { saveBeforeClose } from '../app/saveBeforeClose';
import { documentTabCloseCopy } from '../i18n/documentTabClose';
import { useTranslation } from '../i18n';

export function DocumentCloseDialog({ tab, activate, cancel, close }: {
  tab: { manuscriptId: string; title: string };
  activate?: () => void;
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

  const finish = async (save: boolean) => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      if (!save) {
        if (download && !download.isCurrent()) { setDownload(null); setFailed(true); return; }
        await close();
        return;
      }
      // A background tab must checkpoint and save its own working state.
      activate?.();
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
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      aria-describedby="document-close-title" onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}>
      <h2 id="document-close-question">{download ? t('common.close') : copy.question}</h2>
      <p id="document-close-title" dir="auto">{tab.title}</p>
      {download && <p role="status">{copy.download}</p>}
      {failed && <p role="alert">{copy.failed}</p>}
      <div className="document-close-actions">
        <button type="button" className="studio-menu-secondary-action" onClick={cancel} disabled={busy}>{t('common.cancel')}</button>
        {!download && <button type="button" className="studio-menu-secondary-action" disabled={busy}
          onClick={() => void finish(false)}>{copy.discard}</button>}
        <button type="button" className="studio-menu-primary-action" disabled={busy} onClick={() => void finish(!download)}>{busy ? t('common.loading') : download ? t('common.close') : t('common.save')}</button>
      </div>
    </dialog>
  );
}
