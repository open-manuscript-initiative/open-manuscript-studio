import './PrintProductionPanel.css';
import { useEffect, useRef, useState } from 'react';
import { PrintProductionPreviewDialog } from './PrintProductionPreviewDialog';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { printProductionCopy } from '../i18n/printProduction';
import { pressProofCopy } from '../i18n/pressProof';
import PressSourceGamutMap from './PressSourceGamutMap';
import PressGamutNavigation from './PressGamutNavigation';
import { PRINT_PAGE_FORMATS, cmykScreenPreview, rgbToCmykApproximation, defaultPrintProductionSettings, defaultPrintControlMarks, defaultPrintPreflightProfile, printScreeningForMethod, validatePrintProductionSettings, type PrintProductionSettings, type PrintScreening } from '../model/printProduction';
import { resolvePublicationProfile } from '../model/publicationProfile';
import { loadPublicationStyle, loadPublicationPublisherIdentity } from '../services/publicationStyleExport';
import { preparePressPreviewManuscript, pressPreviewSourceKey, hasActivePressSourceChanged } from '../services/printProductionPreview';
import { getStudioApiBaseUrl } from '../services/studioServer';
import { buildPressHtml, requestPressPackage, type PreparedPressPackage } from '../services/printProductionExport';
import { assessPrinterProfile } from '../services/printValidationReport';
import type { OmiManuscript } from '../types/omi';
import type { PublicationArtifactSidecarInput } from '../services/publicationBuildSidecar';

type PressViewer = typeof import('./PressPdfViewer').default;
// Begin loading the code before a potentially multi-minute server job. A
// deployment may replace an unloaded hashed chunk while the request is active.
let pressViewerModule: Promise<PressViewer> | undefined;
function loadPressViewer(): Promise<PressViewer> {
  return pressViewerModule ??= import('./PressPdfViewer').then(module => module.default).catch(error => {
    pressViewerModule = undefined;
    throw error;
  });
}

export function PrintProductionPanel({ disabled, busy, onBusy, deliver }: {
  disabled: boolean; busy: boolean; onBusy: (busy: boolean) => void;
  deliver: (input: PublicationArtifactSidecarInput, message: string) => Promise<void>;
}) {
  const { locale } = useTranslation(); const c = printProductionCopy(locale); const gamutCopy = pressProofCopy(locale);
  const manuscript = useStudioStore(s => s.manuscript);
  const style = loadPublicationStyle(manuscript);
  const [settings, setSettings] = useState<PrintProductionSettings>(() => style.printProduction ?? defaultPrintProductionSettings());
  const [size, setSize] = useState(() => ({ width: style.page.width, height: style.page.height }));
  const marks = settings.marks ?? defaultPrintControlMarks();
  const screening = settings.screening ?? printScreeningForMethod('printer-default');
  const [error, setError] = useState('');
  const [gamutPage,setGamutPage] = useState('1');
  const [retainGamutSource,setRetainGamutSource]=useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [Viewer, setViewer] = useState<PressViewer | null>(null);
  const [viewerLoadFailed, setViewerLoadFailed] = useState(false);
  useEffect(() => {
    if (!dialogOpen) return;
    let disposed = false;
    setViewerLoadFailed(false);
    void loadPressViewer().then(component => {
      if (!disposed) setViewer(() => component);
    }, () => {
      if (!disposed) setViewerLoadFailed(true);
    });
    return () => { disposed = true; };
  }, [dialogOpen]);
  const [phase, setPhase] = useState<'source' | 'worker' | 'ready' | 'error'>('source');
  const [review, setReview] = useState<{
    source: OmiManuscript; sourceKey: string; context: string; candidate: OmiManuscript; html: string; result: PreparedPressPackage;
  } | null>(null);
  const [pdfUrl, setPdfUrl] = useState('');
  const reviewScreen = review?.result.jobTicket.screening.requested;
  const generation = useRef<{ ticket: number; mounted: boolean; controller?: AbortController; finalizer?: AbortController; accepting?: boolean; activeSourceKey: string | null }>({ ticket: 0, mounted: false, activeSourceKey: null });
  const storedSettings = JSON.stringify(style.printProduction ?? defaultPrintProductionSettings());
  const sourceStyle = JSON.stringify(style);
  useEffect(() => {
    setSettings(JSON.parse(storedSettings) as PrintProductionSettings);
    setSize({ width: style.page.width, height: style.page.height });
    setReview(null); generation.current.ticket++;
  }, [storedSettings, style.page.width, style.page.height]);
  useEffect(() => {
    // A pending response must not revive an obsolete preview after a document edit or unmount.
    const lifecycle = generation.current; lifecycle.mounted = true;
    const unsubscribe = useStudioStore.subscribe((next, previous) => {
      if (!lifecycle.accepting && hasActivePressSourceChanged(lifecycle.activeSourceKey, next.manuscript, previous.manuscript)) {
        lifecycle.activeSourceKey = null; lifecycle.ticket++;
        setReview(null); setError(c.stale); setPhase('error');
        lifecycle.controller?.abort(); lifecycle.finalizer?.abort();
      }
    });
    return () => { unsubscribe(); lifecycle.mounted = false; lifecycle.activeSourceKey = null; lifecycle.ticket++; lifecycle.controller?.abort(); lifecycle.finalizer?.abort(); };
  }, [c.stale]);
  useEffect(() => { generation.current.ticket++; setReview(null); }, [sourceStyle]);
  useEffect(() => {
    if (!review) { setPdfUrl(''); return; }
    const url = URL.createObjectURL(review.result.pdf); setPdfUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [review]);
  function change(next: PrintProductionSettings) {
    generation.current.ticket++; setReview(null); setSettings(next);
    try { validatePrintProductionSettings(next); setError(''); }
    catch { setError(c.invalid); }
  }
  function pageSize(width: number, height: number) {
    generation.current.ticket++; setReview(null); setSize({ width, height }); setError('');
  }
  const preset = PRINT_PAGE_FORMATS.find(f => Math.abs(f.width-size.width)<.05 && Math.abs(f.height-size.height)<.05)?.id ?? '';
  function sourceContext(source: OmiManuscript): string {
    return JSON.stringify([getStudioApiBaseUrl(), loadPublicationStyle(source), loadPublicationPublisherIdentity()]);
  }
  function closePreview() {
    if (generation.current.finalizer) return;
    generation.current.activeSourceKey = null;
    generation.current.ticket++;
    generation.current.controller?.abort(); generation.current.controller = undefined;
    onBusy(false); setDialogOpen(false); setReview(null); setError('');
  }
  async function previewPress() {
    if (disabled || busy || generation.current.controller || generation.current.finalizer) return;
    const requestedGamutPage=Number(gamutPage);
    if(!/^\d+$/.test(gamutPage)||!Number.isInteger(requestedGamutPage)||requestedGamutPage<1||requestedGamutPage>2000){setError(gamutCopy.gamutPageInvalid);return;}
    try { validatePrintProductionSettings(settings); } catch { setError(c.invalid); return; }
    if (![size.width,size.height].every(n => Number.isFinite(n) && n >= 20 && n <= 1200)) { setError(c.invalid); return; }
    // Flush existing author edits before capturing the source. Draft press settings
    // remain detached; an idle checkpoint cannot silently discard a long render.
    useStudioStore.getState().checkpoint('export');
    const ticket = ++generation.current.ticket;
    const controller = new AbortController(); generation.current.controller = controller;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 660_000);
    setReview(null); setDialogOpen(true); setPhase('source'); onBusy(true); setError('');
    try {
      const { manuscript: source, pendingChangeSet } = useStudioStore.getState();
      const sourceKey = pressPreviewSourceKey(source);
      generation.current.activeSourceKey = sourceKey;
      const context = sourceContext(source);
      const current = loadPublicationStyle(source);
      const candidate = preparePressPreviewManuscript(source, pendingChangeSet,
        { ...current, page: { ...current.page, ...size }, printProduction: structuredClone(settings) });
      const profile = resolvePublicationProfile(candidate);
      const html = await buildPressHtml(candidate, profile, settings);
      if (ticket !== generation.current.ticket || controller.signal.aborted || context !== sourceContext(source)) throw new Error(c.stale);
      setPhase('worker');
      const result = await requestPressPackage(html, settings, controller.signal, requestedGamutPage, retainGamutSource);
      if (ticket !== generation.current.ticket || sourceKey !== pressPreviewSourceKey(useStudioStore.getState().manuscript) || context !== sourceContext(source)) throw new Error(c.stale);
      setReview({ source, sourceKey, context, candidate, html, result }); setPhase('ready');
    } catch (e) {
      if (generation.current.mounted && generation.current.controller === controller) {
        generation.current.activeSourceKey = null;
        const detail = e instanceof Error ? e.message : '';
        const diagnostics: Record<string, string> = {
          PRESS_WORKER_BUSY: c.workerBusy, PRESS_WORKER_TIMEOUT: c.workerTimeout,
          PRESS_VALIDATION_POLICY_FAILED: c.policyFailed, PRESS_SOURCE_RENDER_FAILED: c.sourceRenderFailed,
          PRESS_ICC_FAILED: c.iccFailed, PRESS_PREPARATION_FAILED: c.preparationFailed,
          PRESS_GHOSTSCRIPT_FAILED: c.ghostscriptFailed, PRESS_ARTIFACT_FAILED: c.artifactFailed,
          PRESS_STRUCTURE_FAILED: c.structureFailed, PRESS_PARTIAL_PREFLIGHT_FAILED: c.partialFailed,
          PRESS_PDFX_VALIDATION_FAILED: c.fullValidationFailed,
        };
        setError(ticket !== generation.current.ticket ? c.stale : timedOut ? c.previewTimeout
          : detail === 'PRESS_WORKER_INCOMPATIBLE' ? c.workerIncompatible : detail === 'PRESS_WORKER_UNAVAILABLE' ? c.workerUnavailable : detail === 'PRESS_SESSION_REQUIRED' ? c.sessionRequired
          : Object.hasOwn(diagnostics, detail) ? `${c.previewFailed} ${diagnostics[detail]}` : `${c.previewFailed} ${detail}`);
        setPhase('error');
      }
    } finally {
      clearTimeout(timeout);
      if (generation.current.controller === controller) { generation.current.controller = undefined; onBusy(false); }
    }
  }
  async function finalizePress() {
    if (disabled || busy || !review || generation.current.finalizer) return;
    const sourceStillCurrent = () => review.sourceKey === pressPreviewSourceKey(useStudioStore.getState().manuscript)
      && review.context === sourceContext(review.source);
    if (!sourceStillCurrent()) {
      generation.current.activeSourceKey = null;
      setReview(null); setError(c.stale); setPhase('error'); return;
    }
    const finalizer = new AbortController();
    const ticket = generation.current.ticket;
    generation.current.finalizer = finalizer;
    onBusy(true); setError('');
    try {
      const archive = await review.result.buildArchive(finalizer.signal);
      // The async CRC/ZIP step may yield to edits, navigation or unmount.
      // Revalidate before adopting any draft settings or delivering bytes.
      if (!generation.current.mounted || finalizer.signal.aborted || ticket !== generation.current.ticket || !sourceStillCurrent()) {
        throw new Error(c.stale);
      }
      generation.current.activeSourceKey = null;
      // Adopt exactly the revision rendered for review, then deliver those same bytes.
      // This synchronous check/adoption cannot overwrite intervening author edits.
      generation.current.accepting = true;
      try { useStudioStore.setState({ manuscript: review.candidate, pendingChangeSet: null }); }
      finally { generation.current.accepting = false; }
      const committed = review.candidate;
      const profile = resolvePublicationProfile(committed);
      const base = committed.title.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0,80) || 'publication';
      await deliver({ manuscript: committed, profile, artifact: archive, fileName: `${base}.${settings.standard}.zip`,
        format: 'custom', mediaType: 'application/zip', renderer: 'omi-print-production', rendererVersion: review.result.rendererVersion,
        rendererInput: { value: JSON.stringify({ html: review.html, settings }), mediaType: 'application/json' },
      }, c.ready);
      setReview(null); setDialogOpen(false);
    } catch (e) {
      if (generation.current.mounted) { generation.current.activeSourceKey = null; setReview(null); setPhase('error'); setError(finalizer.signal.aborted ? c.stale : e instanceof Error ? e.message : c.invalid); }
    } finally { generation.current.finalizer = undefined; if (generation.current.mounted) onBusy(false); }
  }
  return <fieldset className="print-production-panel" disabled={disabled}>
    <legend>{c.title}</legend>
    <p className="studio-settings-hint">{c.draftHelp}</p>
    <div className="studio-manuscript-fields">
      <label>{c.format}<select value={preset} onChange={e => { const f = PRINT_PAGE_FORMATS.find(x => x.id === e.target.value); if (f) pageSize(f.width,f.height); }}>
        <option value="">{c.custom}</option>{PRINT_PAGE_FORMATS.map(f => <option key={f.id} value={f.id}>{f.name} — {f.width} × {f.height} mm</option>)}
      </select></label>
      <label>{c.width}<input type="number" min={20} max={1200} step={.1} value={Number.isFinite(size.width) ? size.width : ''} onChange={e => pageSize(e.target.valueAsNumber, size.height)} /></label>
      <label>{c.height}<input type="number" min={20} max={1200} step={.1} value={Number.isFinite(size.height) ? size.height : ''} onChange={e => pageSize(size.width, e.target.valueAsNumber)} /></label>
      <label>{c.standard}<select value={settings.standard} onChange={e => change({ ...settings, standard: e.target.value as PrintProductionSettings['standard'] })}>
        <option value="pdfx-4">PDF/X-4 (ISO 15930-7)</option><option value="pdfx-1a">PDF/X-1a:2001 (ISO 15930-1)</option>
      </select></label>
      <label>{c.condition}<select value={settings.condition} onChange={e => change({ ...settings, condition: e.target.value as PrintProductionSettings['condition'] })}>
        <option value="fogra51">{c.coated}</option><option value="fogra52">{c.uncoated}</option><option value="fogra39">{c.legacy}</option><option value="printer-cmyk">{c.printer}</option>
      </select></label>
      <label>{c.intent}<select value={settings.intent} onChange={e => change({ ...settings, intent: e.target.value as PrintProductionSettings['intent'] })}>
        {(['relative','perceptual','absolute','saturation'] as const).map(x => <option key={x} value={x}>{c[x]}</option>)}
      </select></label>
      <label>{c.bleed}<input type="number" min={0} max={20} step={.1} value={settings.bleedMm} onChange={e => change({ ...settings, bleedMm: e.target.valueAsNumber })} /></label>
      <label>{c.limit}<input type="number" min={100} max={400} value={settings.maxInkPercent} onChange={e => change({ ...settings, maxInkPercent: e.target.valueAsNumber })} /></label>
      <label>{c.overprint}<select value={settings.overprint} onChange={e => change({ ...settings, overprint: e.target.value as PrintProductionSettings['overprint'] })}>
        <option value="preserve">{c.preserve}</option><option value="knockout">{c.knockout}</option>
      </select></label>
    </div>
    <div className="print-production-basic-checks">
    {(['cropMarks','blackPointCompensation','preserveBlack'] as const).map((key,i) => <label key={key} className="print-production-check"><input type="checkbox" checked={settings[key]} onChange={e => change({ ...settings, [key]: e.target.checked })} />{[c.marks,c.bpc,c.black][i]}</label>)}
    </div>
    <fieldset>
      <legend>{c.printerProfile}</legend>
      <p className="studio-settings-hint">{c.profileHelp}</p>
      <label className="print-production-check"><input type="checkbox" checked={!!settings.preflightProfile}
        onChange={e => { if (e.target.checked) change({ ...settings, preflightProfile: defaultPrintPreflightProfile() });
          else { const { preflightProfile: _unused, ...rest } = settings; void _unused; change(rest); } }} />{c.profileEnable}</label>
      {settings.preflightProfile && <div className="studio-manuscript-fields">
        <label>{c.profileName}<input maxLength={80} value={settings.preflightProfile.name}
          onChange={e => change({ ...settings, preflightProfile: { ...settings.preflightProfile!, name: e.target.value } })} /></label>
        {(['maxVectorCmykPercent','maxSampledCmykPercent','minImageAxisDpi'] as const).map((key,i) =>
          <label key={key}>{[c.profileVector,c.profileImage,c.profileDpi][i]}
            <input type="number" min={i===2?1:0} max={i===2?9600:400} step="any"
              value={settings.preflightProfile![key] ?? ''}
              onChange={e => change({ ...settings, preflightProfile: { ...settings.preflightProfile!, [key]: e.target.value === '' ? null : e.target.valueAsNumber } })} /></label>)}
        <label className="print-production-check"><input type="checkbox" checked={settings.preflightProfile.warnInvalidOverprint}
          onChange={e => change({ ...settings, preflightProfile: { ...settings.preflightProfile!, warnInvalidOverprint: e.target.checked } })} />{c.profileOverprint}</label>
      </div>}
    </fieldset>
    <div className="print-production-technical-grid">
    <fieldset className="print-production-control-marks">
      <legend>{c.controlMarks}</legend>
      <p className="studio-settings-hint">{c.markHelp}</p>
      {(['registrationMarks','bleedMarks','colorBars','grayScale','pageInformation'] as const).map(key =>
        <label key={key} className="print-production-check"><input type="checkbox" checked={marks[key]}
          onChange={e => change({ ...settings, marks: { ...marks, [key]: e.target.checked } })} />{c[key]}</label>)}
      <div className="studio-manuscript-fields">
        {(['offsetMm','lengthMm','lineWidthPt'] as const).map((key,i) => <label key={key}>{[c.markOffset,c.markLength,c.markWeight][i]}
          <input type="number" min={[.5,2,.1][i]} max={[20,15,2][i]} step={key === 'lineWidthPt' ? .025 : .1} value={Number.isFinite(marks[key]) ? marks[key] : ''}
            onChange={e => change({ ...settings, marks: { ...marks, [key]: e.target.valueAsNumber } })} /></label>)}
      </div>
      <p className="studio-settings-hint">{c.foldHelp}</p>
      {marks.foldMarks.map((fold,index) => <div key={index} role="group" aria-label={`${c.fold} ${index+1}`} className="studio-manuscript-fields">
        <label>{c.foldAxis}<select value={fold.axis} onChange={e => change({ ...settings, marks: { ...marks, foldMarks: marks.foldMarks.map((f,i) => i === index ? { ...f, axis: e.target.value as 'vertical' | 'horizontal' } : f) } })}>
          <option value="vertical">{c.verticalFold}</option><option value="horizontal">{c.horizontalFold}</option>
        </select></label>
        <label>{fold.axis === 'vertical' ? c.foldFromLeft : c.foldFromTop}<input type="number" min={.5} max={fold.axis === 'vertical' ? size.width-.5 : size.height-.5} step={.1}
          value={Number.isFinite(fold.positionMm) ? fold.positionMm : ''} onChange={e => change({ ...settings, marks: { ...marks, foldMarks: marks.foldMarks.map((f,i) => i === index ? { ...f, positionMm: e.target.valueAsNumber } : f) } })} /></label>
        <button type="button" onClick={() => change({ ...settings, marks: { ...marks, foldMarks: marks.foldMarks.filter((_,i) => i !== index) } })}>{c.removeFold}</button>
      </div>)}
      <button type="button" disabled={marks.foldMarks.length >= 16} onClick={() => change({ ...settings,
        marks: { ...marks, foldMarks: [...marks.foldMarks, { axis: 'vertical', positionMm: Array.from({length:17},(_,i) => Number((size.width/(i+2)).toFixed(2))).find(p => !marks.foldMarks.some(f => f.axis === 'vertical' && f.positionMm === p)) ?? size.width/2 }] } })}>{c.addFold}</button>
    </fieldset>
    <fieldset className="print-production-screening">
      <legend>{c.screening}</legend>
      <p className="studio-settings-hint">{c.screeningHelp}</p>
      <label>{c.screenMethod}<select value={screening.method} onChange={e => change({ ...settings, screening: printScreeningForMethod(e.target.value as PrintScreening['method']) })}>
        <option value="printer-default">{c.screenDefault}</option><option value="am">{c.screenAm}</option><option value="fm">{c.screenFm}</option><option value="hybrid">{c.screenHybrid}</option>
      </select></label>
      <div className="studio-manuscript-fields">
        {(screening.method === 'am' || screening.method === 'hybrid') && <>
          <label>{c.screenFrequency}<input type="number" min={20} max={600} step={1} value={Number.isFinite(screening.frequencyLpi) ? screening.frequencyLpi : ''}
            onChange={e => change({ ...settings, screening: { ...screening, frequencyLpi: e.target.valueAsNumber } })} /></label>
          <label>{c.screenDotShape}<select value={screening.dotShape} onChange={e => change({ ...settings, screening: { ...screening, dotShape: e.target.value as 'round' | 'elliptical' | 'square' } })}>
            <option value="round">{c.dotRound}</option><option value="elliptical">{c.dotElliptical}</option><option value="square">{c.dotSquare}</option>
          </select></label>
          {(['cyan','magenta','yellow','black'] as const).map((key,i) => <label key={key}>{['C','M','Y','K'][i]} {c.screenAngle}
            <input type="number" min={0} max={180} step={.1} value={Number.isFinite(screening.angles[key]) ? screening.angles[key] : ''}
              onChange={e => change({ ...settings, screening: { ...screening, angles: { ...screening.angles, [key]: e.target.valueAsNumber } } })} /></label>)}
        </>}
        {(screening.method === 'fm' || screening.method === 'hybrid') && <label>{c.screenDotSize}<input type="number" min={1} max={200} step={1} value={Number.isFinite(screening.dotSizeUm) ? screening.dotSizeUm : ''}
          onChange={e => change({ ...settings, screening: { ...screening, dotSizeUm: e.target.valueAsNumber } })} /></label>}
      </div>
    </fieldset>
    </div>
    <h5>{c.inks}</h5><p className="studio-settings-hint">{c.help}</p>
    {settings.inks.map((ink,index) => <div key={index} className="print-production-ink studio-manuscript-fields">
      <label>{c.name}<input value={ink.name} maxLength={80} onChange={e => change({ ...settings, inks: settings.inks.map((x,i) => i === index ? { ...x, name: e.target.value } : x) })} /></label>
      <label>{c.source}<input type="color" value={ink.sourceRgb} onChange={e => change({ ...settings, inks: settings.inks.map((x,i) => i === index ? { ...x, sourceRgb: e.target.value, cmyk: rgbToCmykApproximation(e.target.value) } : x) })} /></label>
      <label>{c.kind}<select value={ink.kind} onChange={e => change({ ...settings, inks: settings.inks.map((x,i) => i === index ? { ...x, kind: e.target.value as 'process' | 'spot' } : x) })}><option value="process">{c.process}</option><option value="spot">{c.spot}</option></select></label>
      {(['C','M','Y','K'] as const).map((channel,j) => <label key={channel}>{channel} (%)<input type="number" min={0} max={100} step={0.01} value={ink.cmyk[j]} onChange={e => change({ ...settings, inks: settings.inks.map((x,i) => i === index ? { ...x, cmyk: x.cmyk.map((v,k) => k === j ? e.target.valueAsNumber : v) as typeof ink.cmyk } : x) })} /></label>)}
      <label className="print-production-check"><input type="checkbox" checked={ink.overprint} onChange={e => change({ ...settings, inks: settings.inks.map((x,i) => i === index ? { ...x, overprint: e.target.checked } : x) })} />{c.inkOverprint}</label>
      <span>{c.preview}: <span style={{ background: cmykScreenPreview(ink.cmyk), display: 'inline-block', width: '2em', height: '1em', border: '1px solid currentColor' }} /></span>
      <button type="button" onClick={() => change({ ...settings, inks: settings.inks.map((x,i) => i === index ? { ...x, cmyk: rgbToCmykApproximation(x.sourceRgb) } : x) })}>{c.fromRgb}</button>
      <button type="button" onClick={() => change({ ...settings, inks: settings.inks.filter((_,i) => i !== index) })}>{c.remove}</button>
    </div>)}
    <button type="button" disabled={disabled || settings.inks.length >= 32} onClick={() => {
      const index = settings.inks.length;
      const color = Array.from({ length: 33 },(_,i) => '#' + (0xff0000-i*6553).toString(16).padStart(6,'0')).find(x => !settings.inks.some(ink => ink.sourceRgb.toLowerCase() === x)) ?? '#ff0000';
      let name = `Ink ${index+1}`; while (settings.inks.some(x => x.name === name)) name += '+';
      change({ ...settings, inks: [...settings.inks, { name, sourceRgb: color, kind: 'process', cmyk: rgbToCmykApproximation(color), overprint: false }] });
    }}>{c.add}</button>
    <p className="studio-settings-hint">{c.validation}</p>
    <label>{gamutCopy.gamutPageSelect}<input type="number" min={1} max={2000} step={1} value={gamutPage} disabled={busy||disabled||dialogOpen}
      onChange={event=>{setGamutPage(event.currentTarget.value);setError('');}} /></label>
    <p className="studio-settings-hint">{gamutCopy.gamutPageHelp}</p>
    <label><input type="checkbox" checked={retainGamutSource} disabled={busy||disabled||dialogOpen} onChange={event=>setRetainGamutSource(event.currentTarget.checked)}/>{gamutCopy.gamutNavigationEnable}</label>
    <p className="studio-settings-hint">{gamutCopy.gamutNavigationConsent}</p>
    {error && !dialogOpen && <p role="alert">{error}</p>}
    <button type="button" className="studio-menu-primary-action" onClick={() => void previewPress()}>{busy ? c.preparing : c.previewAction}</button>
    {dialogOpen && <PrintProductionPreviewDialog title={c.reviewTitle} closeLabel={c.closePreview} onClose={closePreview} closeDisabled={Boolean(generation.current.finalizer)}>
      {(phase === 'source' || phase === 'worker') && !error && <p role="status" aria-live="polite">{phase === 'source' ? c.preparingSource : c.waitingForPdf}</p>}
      {busy && phase === 'ready' && <p role="status">{c.finalizing}</p>}
      {error && <p role="alert">{error}</p>}
      {review && phase === 'ready' && <section className="print-production-review" aria-label={c.reviewTitle}>
      {pdfUrl && <>
        {Viewer ? <Viewer pdf={review.result.pdf} locale={locale} proofDefaultThreshold={review.result.report.settings.preflightProfile?.maxSampledCmykPercent ?? null} proofBinding={{ pdfSha256: review.result.report.pdfSha256, iccSha256: review.result.report.iccSha256, pageCount: review.result.report.pages.length, spotCount: review.result.report.spotPlates.length }} />
          : viewerLoadFailed ? <p role="alert">{c.pdfViewerLoadFailed}</p>
          : <p role="status">{c.loadingPdf}</p>}
        <div className="print-production-proof-links">
          <a href={pdfUrl} target="_blank" rel="noopener noreferrer">{c.openPdf}</a>
          <a href={pdfUrl} download="publication.pdf">{c.downloadProof}</a>
        </div>
      </>}
      <details className="print-production-preview-details">
        <summary>{c.reviewDetails} — {review.result.report.standard === 'pdfx-4' ? 'PDF/X-4' : 'PDF/X-1a:2001'} · {c.checks}: {c.checksPassed} · {c.independent}: {review.result.report.independentPdfXValidation === 'passed' ? c.checksPassed : c.notRun}</summary>
        <div className="print-production-preview-report">
      <p>{c.exactPreview}</p>
      <dl className="print-production-summary">
        <dt>{c.standard}</dt><dd>{review.result.report.standard === 'pdfx-4' ? 'PDF/X-4' : 'PDF/X-1a:2001'}</dd>
        <dt>{c.condition}</dt><dd>{({ fogra51: c.coated, fogra52: c.uncoated, fogra39: c.legacy, 'printer-cmyk': c.printer })[review.result.report.settings.condition]}</dd>
        <dt>{c.pageCount}</dt><dd>{review.result.report.pages.length}</dd>
        <dt>{c.fonts}</dt><dd>{review.result.report.embeddedFontCount}</dd>
        <dt>{c.plates}</dt><dd>{review.result.report.spotPlates.join(', ') || c.noSpots}</dd>
        <dt>{c.checks}</dt><dd>{c.checksPassed}</dd>
        <dt>{c.partialPreflight}</dt><dd>{review.result.report.partialPreflight ? `${c.checksPassed} (${Object.keys(review.result.report.partialPreflight.checks).length}/${Object.keys(review.result.report.partialPreflight.checks).length}) · pikepdf ${review.result.report.partialPreflight.version}` : c.notRun}</dd>
        {review.result.report.partialPreflight?.productionMetrics && (() => {
          const m = review.result.report.partialPreflight?.productionMetrics;
          if (!m) return null;
          const show = (v: number | null, suffix = '') => v === null ? c.notRun : v.toLocaleString() + suffix;
          return <>
            <dt>{c.productionObservations}</dt><dd>{m.status === 'incomplete' ? c.observationIncomplete : c.observationSampled}</dd>
            <dt>{c.observedVector}</dt><dd>{show(m.maxExplicitVectorCmykPercent, '%')} ({m.vectorCmykOperatorCount})</dd>
            <dt>{c.observedImage}</dt><dd>{show(m.maxSampledCmykPercent, '%')} ({m.sampledCmykImageCount})</dd>
            <dt>{c.observedDpi}</dt><dd>{show(m.minImageAxisDpi)} ({m.imagePlacementCount})</dd>
            <dt>{c.observedSkipped}</dt><dd>{m.unsampledImageCount} / {m.unsupportedPlacementCount}</dd>
            <dt>{c.observedOverprint}</dt><dd>{m.overprintStateCount} / {m.invalidOverprintStateCount}</dd>
          </>;
        })()}
        {review.result.report.settings.preflightProfile && <>
          <dt>{c.printerProfile}</dt><dd>{review.result.report.settings.preflightProfile.name}</dd>
          {assessPrinterProfile(review.result.report.settings.preflightProfile, review.result.report.partialPreflight?.productionMetrics).map(check =>
            <div key={check.key} style={{ display: 'contents' }}>
              <dt>{({vector:c.profileVector,image:c.profileImage,dpi:c.profileDpi,overprint:c.profileOverprint})[check.key]}</dt>
              <dd>{check.observed ?? '—'} / {check.limit} · {check.status === 'warning' ? c.profileWarning : check.status === 'not-measured' ? c.profileMissing : c.profileWithin}</dd>
            </div>)}
        </>}
        <dt>{c.independent}</dt><dd>{review.result.report.independentPdfXValidation === 'passed' ? c.checksPassed : c.notRun}</dd>
        <dt>{c.validationPolicy}</dt><dd>{review.result.report.independentPdfXValidationRequired === true ? c.validationRequired : review.result.report.independentPdfXValidationRequired === false ? c.validationOptional : c.validationUnknown}</dd>
        {review.result.report.validator && <><dt>{c.validatorIdentity}</dt><dd>{review.result.report.validator.name} · {review.result.report.validator.version}</dd></>}
        {review.result.report.independentPdfXValidation === 'not-run' && <><dt>{c.validationNotice}</dt><dd>{c.validationNotRunHelp}</dd></>}
      </dl>
      {review.result.report.sourceGamut && <details className="press-source-gamut">
        <summary>{gamutCopy.gamutTitle}</summary>
        <p>{gamutCopy.gamutScope}</p>
        {review.result.report.sourceGamut.status==='unavailable' ? <p>{gamutCopy.gamutUnavailable}</p> : (()=>{
          const g=review.result.report.sourceGamut;
          if(g?.status!=='scanned') return null;
          return <>
            <p>{gamutCopy.gamutAlarm}: {g.colors.filter(color=>color.alarm).length} / {g.colors.length} · {gamutCopy.gamutSkipped}: {g.skippedRgbDeclarations}</p>
            {!g.colors.length && <p>{gamutCopy.gamutNoColors}</p>}
            {!!g.colors.length && <div className="print-production-table-wrap"><table>
              <thead><tr><th scope="col">sRGB</th><th scope="col">{gamutCopy.gamutDeclarations}</th><th scope="col">{gamutCopy.gamutTitle}</th></tr></thead>
              <tbody>{[...g.colors].sort((a,b)=>Number(b.alarm)-Number(a.alarm)).map(color=>{
                const hex='#'+color.rgb16.map(n=>Math.round(n/257).toString(16).padStart(2,'0')).join('');
                return <tr key={color.rgb16.join(',')}><td><span className="press-gamut-swatch" style={{backgroundColor:hex}} aria-hidden="true"/>{hex} ({color.rgb16.join(', ')})</td>
                  <td>{color.declarations.toLocaleString(locale)}</td><td>{color.alarm?gamutCopy.gamutAlarm:gamutCopy.gamutNoAlarm}</td></tr>;
              })}</tbody>
            </table></div>}
            <h5>{gamutCopy.imageGamutTitle}</h5>
            <p>{gamutCopy.imageGamutScope}</p>
            {g.imageGamut?.status==='sampled' ? <>
              <p>{gamutCopy.imageGamutExamined}: {g.imageGamut.examinedReferences} · {gamutCopy.imageGamutSkipped}: {g.imageGamut.skippedReferences}</p>
              {g.imageGamut.truncated && <p role="status">{gamutCopy.imageGamutTruncated}</p>}
              {!g.imageGamut.records.length && <p>{gamutCopy.imageGamutNoImages}</p>}
              {!!g.imageGamut.records.length && <div className="print-production-table-wrap"><table>
                <thead><tr><th scope="col">{gamutCopy.imageGamutPage}</th><th scope="col">{gamutCopy.imageGamutReference}</th><th scope="col">{gamutCopy.imageGamutSourceProfile}</th><th scope="col">{gamutCopy.imageGamutSamples}</th><th scope="col">{gamutCopy.imageGamutAlarms}</th></tr></thead>
                <tbody>{g.imageGamut.records.map(entry=><tr key={entry.reference}>
                  <td>{entry.page}</td><td>{entry.reference} · {entry.width} × {entry.height} px</td>
                  <td title={entry.sourceIccSha256}>{entry.sourceProfile==='embedded-rgb'?gamutCopy.imageGamutEmbedded:gamutCopy.imageGamutAssumed}</td>
                  <td>{entry.samples}</td><td>{entry.alarms} / {entry.samples} ({(entry.alarms*100/entry.samples).toLocaleString(locale,{maximumFractionDigits:1})}%)</td>
                </tr>)}</tbody>
              </table></div>}
            </> : <p>{gamutCopy.imageGamutUnavailable}</p>}
          </>;
        })()}
      </details>}
      {(review.result.report.sourceGamutMap||review.result.gamutSource||retainGamutSource) && <details>
        <summary>{gamutCopy.gamutMapTitle}</summary>
        {review.result.gamutSource ? <PressGamutNavigation key={review.result.gamutSource.sourcePdfSha256} source={review.result.gamutSource} initial={review.result.sourceGamutMapPreview} initialPage={Number(gamutPage)} locale={locale}/> : <>
          {review.result.sourceGamutMapPreview ? <PressSourceGamutMap preview={review.result.sourceGamutMapPreview} locale={locale}/> :
            <p>{gamutCopy.gamutUnavailable} · {gamutCopy.gamutMapPage}: {gamutPage}</p>}
          {retainGamutSource&&<p>{gamutCopy.gamutNavigationUnavailable}</p>}
          <p>{gamutCopy.gamutPageHelp}</p>
        </>}
      </details>}
      <details><summary>{c.pageGeometry}</summary><div className="print-production-table-wrap"><table>
        <thead><tr><th>{c.page}</th><th>{c.format}</th><th>{c.bleed}</th><th>{c.mediaSize}</th></tr></thead>
        <tbody>{review.result.report.pages.map((page,i) => <tr key={i}><td>{i+1}</td><td>{page.trimMm.join(' × ')} mm</td><td>{page.bleedMm} mm</td><td>{page.mediaMm ? page.mediaMm.join(' × ') + ' mm' : '—'}</td></tr>)}</tbody>
      </table></div></details>
      <p>{c.contents}: <code>publication.pdf</code>, <code>print-report.json</code>, <code>print-validation.pdf</code>, <code>printer-checks.json</code>, <code>print-job.json</code>, <code>print-job.txt</code>, <code>README.txt</code></p>
      <h5>{c.screening}</h5>
      <p>{({ 'printer-default': c.screenDefault, am: c.screenAm, fm: c.screenFm, hybrid: c.screenHybrid })[review.result.jobTicket.screening.requested.method]}</p>
      {reviewScreen && <dl className="print-production-summary">
        {'frequencyLpi' in reviewScreen && <><dt>{c.screenFrequency}</dt><dd>{reviewScreen.frequencyLpi}</dd>
          <dt>{c.screenDotShape}</dt><dd>{({round:c.dotRound,elliptical:c.dotElliptical,square:c.dotSquare})[reviewScreen.dotShape]}</dd>
          <dt>{c.screenAngle}</dt><dd>C {reviewScreen.angles.cyan}°, M {reviewScreen.angles.magenta}°, Y {reviewScreen.angles.yellow}°, K {reviewScreen.angles.black}°</dd></>}
        {'dotSizeUm' in reviewScreen && <><dt>{c.screenDotSize}</dt><dd>{reviewScreen.dotSizeUm}</dd></>}
      </dl>}
      <p className="studio-settings-hint">{c.screeningHelp}</p>
      <details><summary>{c.jobInstructions}</summary><pre>{JSON.stringify(review.result.jobTicket, null, 2)}</pre></details>
      <button type="button" onClick={() => {
         const url = URL.createObjectURL(review.result.validationPdf);
         const link = document.createElement('a'); link.href = url; link.download = 'print-validation.pdf';
         document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
       }}>{c.validationPdf}</button>
       <details><summary>{c.fullReport}</summary><pre>{JSON.stringify(review.result.report, null, 2)}</pre></details>
      <p className="studio-settings-hint">{c.validation}</p>
        </div>
      </details>
      <div className="print-production-preview-actions">
        <button type="button" className="studio-menu-primary-action" disabled={disabled || busy} onClick={() => void finalizePress()}>{c.finalize}</button>
        <button type="button" disabled={busy} onClick={closePreview}>{c.discardPreview}</button>
      </div>
    </section>}
    </PrintProductionPreviewDialog>}
  </fieldset>;
}
