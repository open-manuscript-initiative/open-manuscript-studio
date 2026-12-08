import { useEffect, useState } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { printProductionCopy } from '../i18n/printProduction';
import { getStudioApiBaseUrl } from '../services/studioServer';
import { PrintProductionPreviewDialog } from './PrintProductionPreviewDialog';
import type PressPdfViewer from './PressPdfViewer';
import './PrintProductionPanel.css';

export function WorkspacePrintPreview({ title, onClose }: { title: string; onClose: () => void }) {
  const { locale } = useTranslation();
  const copy = printProductionCopy(locale);
  const [result, setResult] = useState<{ Viewer: typeof PressPdfViewer; pdf: Blob } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { manuscript } = useStudioStore.getState();
    const server = getStudioApiBaseUrl();
    async function prepare() {
      const [{ default: Viewer }, { renderStyleBasedHtml }, { resolvePublicationProfile },
        { applyPdfInteractionMode, pdfFileName }, { renderPdfArtifact }] = await Promise.all([
        import('./PressPdfViewer'), import('../services/publicationStyleExport'), import('../model/publicationProfile'),
        import('../services/exportPdf'), import('../services/vivliostylePdfApi'),
      ]);
      controller.signal.throwIfAborted();
      const html = await renderStyleBasedHtml(manuscript, resolvePublicationProfile(manuscript), 'print');
      controller.signal.throwIfAborted();
      if (server !== getStudioApiBaseUrl()) throw new Error();
      const { blob } = await renderPdfArtifact(applyPdfInteractionMode(html, 'print', 'publication'),
        pdfFileName(manuscript, 'print'), controller.signal);
      if (!controller.signal.aborted) setResult({ Viewer, pdf: blob });
    }
    void prepare().catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '');
    });
    return () => controller.abort();
  }, []);
  return <PrintProductionPreviewDialog title={title} closeLabel={copy.closePreview} onClose={onClose}>
    {error !== null ? <p role="alert">{copy.previewFailed} {error}</p>
      : result ? <result.Viewer pdf={result.pdf} locale={locale} fitPageInitially />
      : <p role="status">{copy.preparingSource}</p>}
  </PrintProductionPreviewDialog>;
}
