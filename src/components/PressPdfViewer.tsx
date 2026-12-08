import { useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { getPublicationMatterCopy } from '../i18n/publicationMatter';
import { printProductionCopy } from '../i18n/printProduction';
import { pressProofCopy } from '../i18n/pressProof';
import PressProcessInspector from './PressProcessInspector';
import PressOverprintComparison from './PressOverprintComparison';
import PressMonitorProof from './PressMonitorProof';
import { requestAutomaticPressProof, requestAutomaticOverprintComparison } from '../services/pressProofRequest';
import { MAX_AUTOMATIC_PROOF_PDF_BYTES, importPressProof, importOverprintComparison, type ImportedOverprintComparison, type ImportedPressProof, type PressProofBinding, type ProofImageName, type SpotImageName } from '../services/pressProofImport';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** Draw only the selected page from verified local bytes. No browser PDF plugin,
 * annotations, scripts, remote document URLs or unbounded page canvas list.
 */
export default function PressPdfViewer({ pdf, locale, proofBinding, proofDefaultThreshold = null, fitPageInitially = false }: { pdf: Blob; locale: string; proofBinding?: PressProofBinding; proofDefaultThreshold?: number | null; fitPageInitially?: boolean }) {
  const c = printProductionCopy(locale);
  const proofCopy = pressProofCopy(locale);
  const canvas = useRef<HTMLCanvasElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<{ source: Blob; document: pdfjs.PDFDocumentProxy } | null>(null);
  const document = loaded?.source === pdf ? loaded.document : null;
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState<number | 'page'>(fitPageInitially ? 'page' : 1);
  const [{ width, height }, setSize] = useState({ width: 600, height: 0 });
  const fitHeight = zoom === 'page' ? height : 0;
  const zoomFactor = zoom === 'page' ? 1 : zoom;
  const [completed, setCompleted] = useState<{ document: pdfjs.PDFDocumentProxy; page: number; width: number; fitHeight: number; zoom: number | 'page' } | null>(null);
  const [error, setError] = useState('');
  const [proof, setProof] = useState<{ source: Blob; data: ImportedPressProof } | null>(null);
  const [comparison,setComparison] = useState<{source:Blob;data:ImportedOverprintComparison}|null>(null);
  const [comparisonVisible,setComparisonVisible] = useState(false);
  const [proofMode, setProofMode] = useState<'pdf' | 'process-inspector' | ProofImageName>('pdf');
  const [proofError, setProofError] = useState(false);
  const [proofBusy, setProofBusy] = useState(false);
  const [automaticError, setAutomaticError] = useState(false);
  const [threshold, setThreshold] = useState(proofDefaultThreshold === null ? '' : String(proofDefaultThreshold));
  const proofRequest = useRef<AbortController | null>(null);
  const [imageUrl, setImageUrl] = useState<{ image: Blob; url: string } | null>(null);
  const currentComparison = comparison?.source === pdf && comparison.data.page === page ? comparison.data : null;
  const shownComparison = comparisonVisible ? currentComparison : null;
  const currentProof = proof?.source === pdf && proof.data.page === page ? proof.data : null;
  const inspector = proofMode === 'process-inspector' ? currentProof : null;
  const proofImage = proofMode === 'pdf' || proofMode === 'process-inspector' ? undefined : currentProof?.images.get(proofMode);
  const activeImageUrl = imageUrl?.image === proofImage ? imageUrl?.url : undefined;
  useEffect(() => {
    setComparison(null); setComparisonVisible(false);
    setProof(null); setProofMode('pdf'); setProofBusy(false); setProofError(false); setAutomaticError(false);
    setThreshold(proofDefaultThreshold === null ? '' : String(proofDefaultThreshold));
    return () => { proofRequest.current?.abort(); proofRequest.current = null; };
  }, [pdf, proofDefaultThreshold]);
  useEffect(() => {
    if (!proofImage) { setImageUrl(null); return; }
    const url = URL.createObjectURL(proofImage);
    setImageUrl({ image: proofImage, url });
    return () => URL.revokeObjectURL(url);
  }, [proofImage]);
  async function loadProof(files: File[]) {
    if (!proofBinding || !document || !files.length) return;
    proofRequest.current?.abort();
    const controller = new AbortController();
    proofRequest.current = controller;
    setProofBusy(true); setProofError(false); setAutomaticError(false); setComparison(null); setComparisonVisible(false); setProof(null); setProofMode('pdf');
    try {
      if (document.numPages !== proofBinding.pageCount) throw new Error('Page count mismatch');
      const data = await importPressProof(files, proofBinding, controller.signal);
      if (!controller.signal.aborted) {
        setProof({ source: pdf, data }); setPage(data.page); setProofMode('cyan.png');
      }
    } catch { if (!controller.signal.aborted) setProofError(true); }
    finally { if (!controller.signal.aborted) setProofBusy(false); }
  }
  function cancelProof() {
    proofRequest.current?.abort(); proofRequest.current = null; setProofBusy(false);
  }
  async function generateProof(comparing = false) {
    const limit = Number(threshold);
    if (!document || !proofBinding || proofBusy || (comparing ? proofBinding.spotCount !== 0 :
        !threshold.trim() || !Number.isFinite(limit) || limit < 0 || limit > 400) || pdf.size > MAX_AUTOMATIC_PROOF_PDF_BYTES ||
        document.numPages !== proofBinding.pageCount) return;
    cancelProof();
    const controller = new AbortController();
    proofRequest.current = controller;
    setProofBusy(true); setProofError(false); setAutomaticError(false);
    setComparison(null); setComparisonVisible(false); setProof(null); setProofMode('pdf');
    // Keep timeout distinct from navigation cancellation.
    const timer = setTimeout(() => {
      if (proofRequest.current === controller) {
        controller.abort(); proofRequest.current = null; setProofBusy(false); setAutomaticError(true);
      }
    }, 125_000);
    try {
      if (comparing) {
        const data = await requestAutomaticOverprintComparison(pdf, proofBinding, page, controller.signal);
        if (!controller.signal.aborted) { setComparison({source:pdf,data}); setComparisonVisible(true); }
      } else {
        const data = await requestAutomaticPressProof(pdf, proofBinding, page, limit, controller.signal);
        if (!controller.signal.aborted) { setProof({source:pdf,data}); setProofMode('cyan.png'); }
      }
    } catch { if (!controller.signal.aborted) setAutomaticError(true); }
    finally {
      clearTimeout(timer);
      if (proofRequest.current === controller) { proofRequest.current = null; setProofBusy(false); }
    }
  }
  async function loadComparison(files:File[]) {
    if (!proofBinding || !document || !files.length || proofBinding.spotCount !== 0) return;
    cancelProof();
    const controller=new AbortController();
    proofRequest.current=controller;
    setProofBusy(true); setProofError(false); setAutomaticError(false);
    setProof(null); setProofMode('pdf'); setComparison(null); setComparisonVisible(false);
    try {
      if(document.numPages !== proofBinding.pageCount) throw new Error('Page count mismatch');
      const data=await importOverprintComparison(files,proofBinding,controller.signal);
      if(!controller.signal.aborted) { setComparison({source:pdf,data}); setPage(data.page); setComparisonVisible(true); }
    } catch { if(!controller.signal.aborted) setProofError(true); }
    finally { if(proofRequest.current===controller) { proofRequest.current=null; setProofBusy(false); } }
  }
  function selectPage(next: number) {
    cancelProof(); setComparisonVisible(false); setPage(next); setProofMode('pdf'); setProofError(false); setAutomaticError(false);
  }
  const proofLabels: Record<Exclude<ProofImageName, SpotImageName>, string> = {
    'cyan.png': proofCopy.cyan, 'magenta.png': proofCopy.magenta,
    'yellow.png': proofCopy.yellow, 'black.png': proofCopy.black,
    'process-tac.png': proofCopy.tac, 'process-over-limit.png': proofCopy.mask,
    'icc-relative.png': proofCopy.relative, 'icc-absolute.png': proofCopy.absolute,
  };

  function proofLabel(name: ProofImageName): string {
    if (name.startsWith('spot-')) {
      const spot = currentProof?.spotPlates?.find(item => item.artifact === name);
      return proofCopy.spotPlate + ': ' + (spot?.name ?? name);
    }
    return proofLabels[name as Exclude<ProofImageName, SpotImageName>];
  }

  // Readiness describes the current render input, not a previous effect's
  // boolean. Navigation/resize/zoom invalidates it in the same React render.
  const rendered = document !== null && completed?.document === document && completed.page === page
    && completed.width === width && completed.fitHeight === fitHeight && completed.zoom === zoom;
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
      const verticalPadding = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
      const width = Math.max(1, Math.floor(target.clientWidth - padding));
      const height = fitPageInitially ? Math.max(1, Math.floor(target.clientHeight - verticalPadding)) : 0;
      setSize(size => size.width === width && size.height === height ? size : { width, height });
    };
    let frame = 0;
    const resize = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    measure();
    resize.observe(target);
    return () => { resize.disconnect(); cancelAnimationFrame(frame); };
  }, [fitPageInitially]);
  useEffect(() => {
    if (!document || !canvas.current) return;
    const target = canvas.current;
    let disposed = false, task: pdfjs.RenderTask | undefined;
    setCompleted(null); setError('');
    void document.getPage(page).then(async pdfPage => {
      if (disposed) return;
      const base = pdfPage.getViewport({ scale: 1 });
      const scale = zoom === 'page' ? Math.min(width / base.width, Math.max(1, fitHeight) / base.height)
        : width / base.width * zoom;
      const viewport = pdfPage.getViewport({ scale });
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
      if (!disposed) setCompleted({ document, page, width, fitHeight, zoom });
    }).catch(e => { if (!disposed) setError(e instanceof Error ? e.message : String(e)); });
    return () => { disposed = true; task?.cancel(); };
  }, [document, page, width, fitHeight, zoom]);
  return <div className={fitPageInitially ? "press-pdf-viewer press-pdf-viewer--fullscreen" : "press-pdf-viewer"}>
    <div className="press-pdf-toolbar">
      <button type="button" disabled={!document || page <= 1} onClick={() => selectPage(page - 1)}>{c.previousPage}</button>
      <label>{c.pdfPage}<input type="number" min={1} max={document?.numPages ?? 1} value={page}
        disabled={!document} onChange={e => { const p = e.target.valueAsNumber; if (Number.isInteger(p) && p >= 1 && p <= (document?.numPages ?? 1)) selectPage(p); }} /></label>
      <span>/ {document?.numPages ?? '…'}</span>
      <button type="button" disabled={!document || page >= document.numPages} onClick={() => selectPage(page + 1)}>{c.nextPage}</button>
      <label>{c.pdfZoom}<select aria-label={c.pdfZoom} value={zoom} onChange={e => setZoom(e.target.value === 'page' ? 'page' : Number(e.target.value))}>
        {fitPageInitially && <option value="page">{getPublicationMatterCopy(locale).fitPage}</option>}
        <option value={.5}>50%</option><option value={1}>{c.fitWidth}</option><option value={1.5}>150%</option><option value={2}>200%</option>
      </select></label>
    </div>
    {proofBinding && <details className="press-proof-controls">
      <summary>{proofCopy.title}{proof ? ' — ' + c.pdfPage + ' ' + proof.data.page : ''}</summary>
      <p>{proofCopy.autoHelp}</p>
      <label>{proofCopy.threshold}<input type="number" min={0} max={400} step="any" value={threshold} disabled={proofBusy}
        onChange={event => setThreshold(event.target.value)} /></label>
      <button type="button" disabled={!document || proofBusy || !threshold.trim() || !Number.isFinite(Number(threshold)) ||
        Number(threshold) < 0 || Number(threshold) > 400 || pdf.size > MAX_AUTOMATIC_PROOF_PDF_BYTES}
        onClick={() => void generateProof()}>{proofCopy.generate}</button>
      {pdf.size > MAX_AUTOMATIC_PROOF_PDF_BYTES && <p>{proofCopy.tooLarge}</p>}
      {automaticError && <p role="alert">{proofCopy.autoFailed}</p>}
      {proofBusy && <button type="button" onClick={cancelProof}>{proofCopy.cancel}</button>}
      <p>{proofCopy.importHelp}</p>
      <label>{proofCopy.importFiles}<input type="file" multiple accept=".json,.png" disabled={!document || proofBusy}
        onChange={event => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ''; void loadProof(files); }} /></label>
      {proofBinding.spotCount === 0 && <><p>{proofCopy.comparisonAutoHelp}</p>
        <button type="button" disabled={!document || proofBusy || pdf.size > MAX_AUTOMATIC_PROOF_PDF_BYTES}
          onClick={()=>void generateProof(true)}>{proofCopy.comparisonGenerate}</button></>}
      {proofBinding.spotCount === 0 && <label>{proofCopy.comparisonImport}<input type="file" multiple accept=".json,.png" disabled={!document || proofBusy}
        onChange={event=>{const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';void loadComparison(files);}} /></label>}
      {comparison && <button type="button" onClick={()=>{setComparison(null);setComparisonVisible(false);}}>{proofCopy.clearComparison}</button>}
      {comparison && !currentComparison && <p>{proofCopy.otherPage.replace('{page}',String(comparison.data.page))}</p>}
      {currentComparison && <button type="button" aria-pressed={comparisonVisible} onClick={()=>setComparisonVisible(value=>!value)}>{proofCopy.comparisonTitle}</button>}
      {proofBusy && <p role="status">{proofCopy.loading}</p>}
      {proofError && <p role="alert">{proofCopy.invalid}</p>}
      {proof && <button type="button" onClick={() => { setProof(null); setProofMode('pdf'); setProofError(false); }}>{proofCopy.clear}</button>}
      {proof && !currentProof && <p>{proofCopy.otherPage.replace('{page}', String(proof.data.page))}</p>}
      {currentProof && <>
        <label>{proofCopy.view}<select aria-label={proofCopy.view} value={proofMode} onChange={event => setProofMode(event.target.value as 'pdf' | 'process-inspector' | ProofImageName)}>
          <option value="pdf">{proofCopy.pdf}</option>
          <option value="process-inspector">{proofCopy.processInspector}</option>
          {[...currentProof.images.keys()].map(name => <option key={name} value={name}>{proofLabel(name)}</option>)}
        </select></label>
        <p>{proofCopy.stats.replace('{max}', currentProof.processTacMaximumPercent.toLocaleString(locale, { maximumFractionDigits: 2 }))
          .replace('{limit}', String(currentProof.processTacThresholdPercent))
          .replace('{above}', currentProof.pixelsAboveThreshold.toLocaleString(locale))
          .replace('{total}', currentProof.pixelCount.toLocaleString(locale))}</p>
        <p>{proofCopy.scope}</p>
        {currentProof.rgbProof !== 'rendered' && <p>{proofCopy.spots}</p>}
        {!!currentProof.spotPlates?.length && <p>{proofCopy.spotCount.replace('{count}', String(currentProof.spotPlates.length))}</p>}
        {currentProof.rgbProof !== 'rendered' && !currentProof.spotPlates?.length && <p>{proofCopy.noSpotImages}</p>}
      </>}
    </details>}
    {proofBinding && proofBinding.spotCount===0 && <PressMonitorProof key={proofBinding.pdfSha256+':'+proofBinding.iccSha256} binding={proofBinding} page={page} locale={locale} pdf={pdf} disabled={!document||proofBusy||document.numPages!==proofBinding.pageCount}/>}
    {error ? <p role="alert">{c.pdfViewFailed} {error}</p> : !rendered && !proofImage && !inspector && !shownComparison ? <p role="status">{c.loadingPdf}</p> : null}
    <div ref={container} className="press-pdf-scroll" aria-busy={inspector || shownComparison ? false : proofImage ? !activeImageUrl : !rendered && !error}>
      <canvas ref={canvas} role="img" aria-label={`${c.pdfPreview} — ${c.pdfPage} ${page}`}
        data-rendered={rendered ? 'true' : 'false'} data-rendered-page={rendered ? page : undefined}
        data-rendered-zoom={rendered ? zoom : undefined} style={{ display: proofImage || inspector || shownComparison ? 'none' : undefined, visibility: rendered ? 'visible' : 'hidden' }} />
      {activeImageUrl && proofMode !== 'pdf' && proofMode !== 'process-inspector' && <img className="press-proof-image" src={activeImageUrl} alt={proofLabel(proofMode)} style={{ width: width * zoomFactor }} onError={() => { setProofMode('pdf'); setProofError(true); }} />}
      {shownComparison && <PressOverprintComparison comparison={shownComparison} locale={locale} displayWidth={width * zoomFactor} />}
      {inspector && <PressProcessInspector proof={inspector} locale={locale} displayWidth={width * zoomFactor} />}
    </div>
  </div>;
}
