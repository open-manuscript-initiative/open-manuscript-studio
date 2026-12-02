import { useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { printProductionCopy } from '../i18n/printProduction';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** Draw only the selected page from verified local bytes. No browser PDF plugin,
 * annotations, scripts, remote document URLs or unbounded page canvas list.
 */
export default function PressPdfViewer({ pdf, locale }: { pdf: Blob; locale: string }) {
  const c = printProductionCopy(locale);
  const canvas = useRef<HTMLCanvasElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<{ source: Blob; document: pdfjs.PDFDocumentProxy } | null>(null);
  const document = loaded?.source === pdf ? loaded.document : null;
  const [page, setPage] = useState(1), [zoom, setZoom] = useState(1), [width, setWidth] = useState(600);
  const [completed, setCompleted] = useState<{ document: pdfjs.PDFDocumentProxy; page: number; width: number; zoom: number } | null>(null);
  const [error, setError] = useState('');
  // Readiness describes the current render input, not a previous effect's
  // boolean. Navigation/resize/zoom invalidates it in the same React render.
  const rendered = document !== null && completed?.document === document && completed.page === page
    && completed.width === width && completed.zoom === zoom;
  useEffect(() => {
    let disposed = false, loading: pdfjs.PDFDocumentLoadingTask | undefined;
    setLoaded(null); setPage(1); setError(''); setCompleted(null);
    void pdf.arrayBuffer().then(async bytes => {
      if (disposed) return;
      loading = pdfjs.getDocument({ data: new Uint8Array(bytes), disableWorkerRendering: true, stopAtErrors: true,
        enableXfa: false, useWorkerFetch: false, useWasm: false, canvasMaxAreaInBytes: 32_000_000 });
      const result = await loading.promise;
      if (!disposed) setLoaded({ source: pdf, document: result });
    }).catch(e => { if (!disposed) setError(e instanceof Error ? e.message : String(e)); });
    return () => { disposed = true; void loading?.destroy().catch(() => {}); };
  }, [pdf]);
  useEffect(() => {
    const target = container.current;
    if (!target) return;
    const measure = () => {
      const style = getComputedStyle(target);
      const padding = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
      setWidth(Math.max(1, Math.floor(target.clientWidth - padding)));
    };
    const resize = new ResizeObserver(measure);
    measure();
    resize.observe(target);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    if (!document || !canvas.current) return;
    const target = canvas.current;
    let disposed = false, task: pdfjs.RenderTask | undefined;
    setCompleted(null); setError('');
    void document.getPage(page).then(async pdfPage => {
      if (disposed) return;
      const base = pdfPage.getViewport({ scale: 1 });
      const viewport = pdfPage.getViewport({ scale: width / base.width * zoom });
      const ratio = Math.min(globalThis.devicePixelRatio || 1, 2,
        Math.sqrt(8_000_000 / (viewport.width * viewport.height)), 8192 / Math.max(viewport.width, viewport.height));
      target.width = Math.max(1, Math.floor(viewport.width * ratio));
      target.height = Math.max(1, Math.floor(viewport.height * ratio));
      target.style.width = `${viewport.width}px`; target.style.height = `${viewport.height}px`;
      const context = target.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      task = pdfPage.render({ canvas: target, canvasContext: context, viewport,
        transform: [ratio, 0, 0, ratio, 0, 0], annotationMode: pdfjs.AnnotationMode.DISABLE });
      await task.promise;
      if (!disposed) setCompleted({ document, page, width, zoom });
    }).catch(e => { if (!disposed) setError(e instanceof Error ? e.message : String(e)); });
    return () => { disposed = true; task?.cancel(); };
  }, [document, page, width, zoom]);
  return <div className="press-pdf-viewer">
    <div className="press-pdf-toolbar">
      <button type="button" disabled={!document || page <= 1} onClick={() => setPage(p => p - 1)}>{c.previousPage}</button>
      <label>{c.pdfPage}<input type="number" min={1} max={document?.numPages ?? 1} value={page}
        disabled={!document} onChange={e => { const p = e.target.valueAsNumber; if (Number.isInteger(p) && p >= 1 && p <= (document?.numPages ?? 1)) setPage(p); }} /></label>
      <span>/ {document?.numPages ?? '…'}</span>
      <button type="button" disabled={!document || page >= document.numPages} onClick={() => setPage(p => p + 1)}>{c.nextPage}</button>
      <label>{c.pdfZoom}<select value={zoom} onChange={e => setZoom(Number(e.target.value))}>
        <option value={.5}>50%</option><option value={1}>{c.fitWidth}</option><option value={1.5}>150%</option><option value={2}>200%</option>
      </select></label>
    </div>
    {error ? <p role="alert">{c.pdfViewFailed} {error}</p> : !rendered ? <p role="status">{c.loadingPdf}</p> : null}
    <div ref={container} className="press-pdf-scroll" aria-busy={!rendered && !error}>
      <canvas ref={canvas} role="img" aria-label={`${c.pdfPreview} — ${c.pdfPage} ${page}`}
        data-rendered={rendered ? 'true' : 'false'} data-rendered-page={rendered ? page : undefined}
        data-rendered-zoom={rendered ? zoom : undefined} style={{ visibility: rendered ? 'visible' : 'hidden' }} />
    </div>
  </div>;
}
