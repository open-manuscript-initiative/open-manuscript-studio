import './PrintProductionPanel.css';
import { useEffect, useRef, useState } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { printProductionCopy } from '../i18n/printProduction';
import { PRINT_PAGE_FORMATS, cmykScreenPreview, rgbToCmykApproximation, defaultPrintProductionSettings, defaultPrintControlMarks, printScreeningForMethod, validatePrintProductionSettings, type PrintProductionSettings, type PrintScreening } from '../model/printProduction';
import { resolvePublicationProfile } from '../model/publicationProfile';
import { loadPublicationStyle, loadPublicationPublisherIdentity } from '../services/publicationStyleExport';
import { preparePressPreviewManuscript } from '../services/printProductionPreview';
import { getStudioApiBaseUrl } from '../services/studioServer';
import { buildPressHtml, requestPressPackage, type PreparedPressPackage } from '../services/printProductionExport';
import type { OmiManuscript } from '../types/omi';
import type { PublicationArtifactSidecarInput } from '../services/publicationBuildSidecar';

export function PrintProductionPanel({ disabled, busy, onBusy, deliver }: {
  disabled: boolean; busy: boolean; onBusy: (busy: boolean) => void;
  deliver: (input: PublicationArtifactSidecarInput, message: string) => Promise<void>;
}) {
  const { locale } = useTranslation(); const c = printProductionCopy(locale);
  const manuscript = useStudioStore(s => s.manuscript);
  const style = loadPublicationStyle(manuscript);
  const [settings, setSettings] = useState<PrintProductionSettings>(() => style.printProduction ?? defaultPrintProductionSettings());
  const [size, setSize] = useState(() => ({ width: style.page.width, height: style.page.height }));
  const marks = settings.marks ?? defaultPrintControlMarks();
  const screening = settings.screening ?? printScreeningForMethod('printer-default');
  const [error, setError] = useState('');
  const [review, setReview] = useState<{
    source: OmiManuscript; context: string; candidate: OmiManuscript; html: string; result: PreparedPressPackage;
  } | null>(null);
  const [pdfUrl, setPdfUrl] = useState('');
  const reviewScreen = review?.result.jobTicket.screening.requested;
  const generation = useRef({ ticket: 0, mounted: false });
  const storedSettings = JSON.stringify(style.printProduction ?? defaultPrintProductionSettings());
  const sourceStyle = JSON.stringify(style);
  useEffect(() => {
    setSettings(JSON.parse(storedSettings) as PrintProductionSettings);
    setSize({ width: style.page.width, height: style.page.height });
    setReview(null); setError(''); generation.current.ticket++;
  }, [storedSettings, style.page.width, style.page.height]);
  useEffect(() => {
    // A pending response must not revive an obsolete preview after a document edit or unmount.
    const lifecycle = generation.current; lifecycle.mounted = true;
    const unsubscribe = useStudioStore.subscribe((next, previous) => {
      if (next.manuscript !== previous.manuscript) { generation.current.ticket++; setReview(null); }
    });
    return () => { unsubscribe(); lifecycle.mounted = false; lifecycle.ticket++; };
  }, []);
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
  async function previewPress() {
    if (disabled || busy) return;
    try { validatePrintProductionSettings(settings); } catch { setError(c.invalid); return; }
    if (![size.width,size.height].every(n => Number.isFinite(n) && n >= 20 && n <= 1200)) { setError(c.invalid); return; }
    const ticket = ++generation.current.ticket;
    setReview(null); onBusy(true); setError('');
    try {
      const { manuscript: source, pendingChangeSet } = useStudioStore.getState();
      const context = sourceContext(source);
      const current = loadPublicationStyle(source);
      const candidate = preparePressPreviewManuscript(source, pendingChangeSet,
        { ...current, page: { ...current.page, ...size }, printProduction: structuredClone(settings) });
      const profile = resolvePublicationProfile(candidate);
      const html = await buildPressHtml(candidate, profile, settings);
      const result = await requestPressPackage(html, settings);
      if (ticket !== generation.current.ticket || source !== useStudioStore.getState().manuscript || context !== sourceContext(source)) {
        throw new Error(c.stale);
      }
      setReview({ source, context, candidate, html, result });
    } catch (e) { if (generation.current.mounted) setError(ticket !== generation.current.ticket ? c.stale : e instanceof Error ? e.message : c.invalid); }
    finally { onBusy(false); }
  }
  async function finalizePress() {
    if (disabled || busy || !review) return;
    if (review.source !== useStudioStore.getState().manuscript || review.context !== sourceContext(review.source)) {
      setReview(null); setError(c.stale); return;
    }
    onBusy(true); setError('');
    try {
      // Adopt exactly the revision rendered for review, then deliver those same bytes.
      // This synchronous check/adoption cannot overwrite intervening author edits.
      useStudioStore.setState({ manuscript: review.candidate, pendingChangeSet: null });
      const committed = review.candidate;
      const profile = resolvePublicationProfile(committed);
      const base = committed.title.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0,80) || 'publication';
      await deliver({ manuscript: committed, profile, artifact: review.result.blob, fileName: `${base}.${settings.standard}.zip`,
        format: 'custom', mediaType: 'application/zip', renderer: 'omi-print-production', rendererVersion: review.result.rendererVersion,
        rendererInput: { value: JSON.stringify({ html: review.html, settings }), mediaType: 'application/json' },
      }, c.ready);
      setReview(null);
    } catch (e) { setError(e instanceof Error ? e.message : c.invalid); }
    finally { onBusy(false); }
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
    {(['cropMarks','blackPointCompensation','preserveBlack'] as const).map((key,i) => <label key={key} className="print-production-check"><input type="checkbox" checked={settings[key]} onChange={e => change({ ...settings, [key]: e.target.checked })} />{[c.marks,c.bpc,c.black][i]}</label>)}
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
    {error && <p role="alert">{error}</p>}
    <button type="button" className="studio-menu-primary-action" onClick={() => void previewPress()}>{busy ? c.preparing : c.previewAction}</button>
    {review && <section className="print-production-review" aria-label={c.reviewTitle}>
      <h5>{c.reviewTitle}</h5>
      <p>{c.exactPreview}</p>
      {pdfUrl && <>
        <iframe title={c.pdfPreview} src={pdfUrl} className="print-production-pdf" />
        <a href={pdfUrl} target="_blank" rel="noopener noreferrer">{c.openPdf}</a>
        <a href={pdfUrl} download="publication.pdf">{c.downloadProof}</a>
      </>}
      <dl className="print-production-summary">
        <dt>{c.standard}</dt><dd>{review.result.report.standard === 'pdfx-4' ? 'PDF/X-4' : 'PDF/X-1a:2001'}</dd>
        <dt>{c.condition}</dt><dd>{({ fogra51: c.coated, fogra52: c.uncoated, fogra39: c.legacy, 'printer-cmyk': c.printer })[review.result.report.settings.condition]}</dd>
        <dt>{c.pageCount}</dt><dd>{review.result.report.pages.length}</dd>
        <dt>{c.fonts}</dt><dd>{review.result.report.embeddedFontCount}</dd>
        <dt>{c.plates}</dt><dd>{review.result.report.spotPlates.join(', ') || c.noSpots}</dd>
        <dt>{c.checks}</dt><dd>{c.checksPassed}</dd>
        <dt>{c.independent}</dt><dd>{review.result.report.independentPdfXValidation === 'passed' ? c.checksPassed : c.notRun}</dd>
      </dl>
      <details><summary>{c.pageGeometry}</summary><div className="print-production-table-wrap"><table>
        <thead><tr><th>{c.page}</th><th>{c.format}</th><th>{c.bleed}</th><th>{c.mediaSize}</th></tr></thead>
        <tbody>{review.result.report.pages.map((page,i) => <tr key={i}><td>{i+1}</td><td>{page.trimMm.join(' × ')} mm</td><td>{page.bleedMm} mm</td><td>{page.mediaMm ? page.mediaMm.join(' × ') + ' mm' : '—'}</td></tr>)}</tbody>
      </table></div></details>
      <p>{c.contents}: <code>publication.pdf</code>, <code>print-report.json</code>, <code>print-job.json</code>, <code>print-job.txt</code>, <code>README.txt</code></p>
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
      <details><summary>{c.fullReport}</summary><pre>{JSON.stringify(review.result.report, null, 2)}</pre></details>
      <p className="studio-settings-hint">{c.validation}</p>
      <button type="button" className="studio-menu-primary-action" onClick={() => void finalizePress()}>{c.finalize}</button>
      <button type="button" onClick={() => { generation.current.ticket++; setReview(null); }}>{c.discardPreview}</button>
    </section>}
  </fieldset>;
}
