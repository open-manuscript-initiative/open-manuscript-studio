import { publicationProvenanceBudget } from '../services/publicationProvenanceBudget';
import { publicationErrorMessage } from '../i18n/publicationVerification';
import './PrintProductionPanel.css';
import { useEffect, useRef, useState } from 'react';
import { PrintProductionPreviewDialog } from './PrintProductionPreviewDialog';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { printProductionCopy } from '../i18n/printProduction';
import { pressProofCopy } from '../i18n/pressProof';
import PressSourceGamutMap from './PressSourceGamutMap';
import PressGamutNavigation from './PressGamutNavigation';
import { defaultPrintProductionSettings, validatePrintProductionSettings, type PrintProductionSettings } from '../model/printProduction';
import { PrintProductionFields } from './PrintProductionFields';
import { PressValidationSettings } from './PressValidationSettings';
import { pressValidationCopy } from '../i18n/pressValidation';
import { resolvePublicationProfile } from '../model/publicationProfile';
import { loadPublicationStyle, loadPublicationPublisherIdentity } from '../services/publicationStyleExport';
import { preparePressPreviewManuscript, pressPreviewSourceKey, hasActivePressSourceChanged } from '../services/printProductionPreview';
import { getStudioApiBaseUrl } from '../services/studioServer';
import { buildPressHtml, requestPressPackage, type PreparedPressPackage } from '../services/printProductionExport';
import { assessPrinterProfile } from '../services/printValidationReport';
import { PressEvidenceOverview } from './PressEvidenceOverview';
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
    // A busy tab can be retried without rebuilding the reviewed preview.
    try { publicationProvenanceBudget.assertAvailable(); }
    catch (error) { setError(publicationErrorMessage(locale, error, c.invalid)); return; }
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
      if (generation.current.mounted) { generation.current.activeSourceKey = null; setReview(null); setPhase('error'); setError(finalizer.signal.aborted ? c.stale : publicationErrorMessage(locale, e, c.invalid)); }
    } finally { generation.current.finalizer = undefined; if (generation.current.mounted) onBusy(false); }
  }
  return <fieldset className="print-production-panel" disabled={disabled}>
    <legend>{c.title}</legend>
    <p className="studio-settings-hint">{c.draftHelp}</p>
    <PrintProductionFields mode="live" locale={locale} settings={settings} size={size} disabled={disabled} change={change} pageSize={pageSize} />
    <p className="studio-settings-hint">{c.validation}</p>
    <details className="print-production-validation-connection">
      <summary>{pressValidationCopy(locale).configureInPrint}</summary>
      <PressValidationSettings locale={locale} disabled={disabled || busy || dialogOpen} />
    </details>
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
      <PressEvidenceOverview report={review.result.report} />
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
