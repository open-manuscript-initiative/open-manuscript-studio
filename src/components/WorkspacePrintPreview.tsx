import { useEffect, useState } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { printProductionCopy } from '../i18n/printProduction';
import { LocalPublicationPages } from './LocalPublicationPages';
import { PrintProductionPreviewDialog } from './PrintProductionPreviewDialog';
import { OfflinePrintSettings } from './OfflinePrintSettings';
import './PrintProductionPanel.css';

export function WorkspacePrintPreview({ title, onClose }: { title: string; onClose: () => void }) {
  const { locale } = useTranslation();
  const copy = printProductionCopy(locale);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { manuscript } = useStudioStore.getState();
    async function prepare() {
      const [{ renderStyleBasedHtml }, { resolvePublicationProfile }, { applyPdfInteractionMode }] = await Promise.all([
        import('../services/publicationStyleExport'), import('../model/publicationProfile'), import('../services/exportPdf'),
      ]);
      controller.signal.throwIfAborted();
      const html = await renderStyleBasedHtml(manuscript, resolvePublicationProfile(manuscript), 'print');
      controller.signal.throwIfAborted();
      setResult(applyPdfInteractionMode(html, 'print', 'publication'));
    }
    void prepare().catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '');
    });
    return () => controller.abort();
  }, []);
  return <PrintProductionPreviewDialog title={title} closeLabel={copy.closePreview} onClose={onClose}>
    {error !== null ? <p role="alert">{copy.previewFailed} {error}</p>
      : result ? <LocalPublicationPages html={result} title={title} locale={locale} copy={copy}
        tools={<OfflinePrintSettings locale={locale} />} />
      : <p role="status">{copy.preparingSource}</p>}
  </PrintProductionPreviewDialog>;
}
