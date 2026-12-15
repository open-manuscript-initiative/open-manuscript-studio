import type { ScanCorners } from '../model/scanCorrection';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { assertImageEditingSessionCurrent, type ImageEditingSession } from '../app/imageEditingActions';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { artworkExportCopy } from '../i18n/artworkExport';
import { getImageEditingCopy } from '../i18n/imageEditing';
import { printProductionCopy, printProcessorFailure } from '../i18n/printProduction';
import type { ImageEditRecipe } from '../model/imageEditing';
import { getAppliedPublicationTemplate } from '../model/publicationTemplates';
import { rgbToCmykApproximation, validatePrintProductionSettings, type PrintProductionSettings } from '../model/printProduction';
import { artworkFileName, artworkMm, artworkPaints, artworkPdfDocument, artworkPrintSettings, matchesArtworkPage, sameSize,
  renderArtwork, type ArtworkSize, type ArtworkFormat } from '../services/artworkExport';
import { artworkPngSize } from '../services/svgImageExport';
import { saveExportBlob } from '../services/exportFileDelivery';
import type { PreparedPressPackage } from '../services/printProductionExport';
import { PressEvidenceOverview } from './PressEvidenceOverview';
import { RasterPrintSize } from './RasterPrintSize';
import { rasterWorkspaceCopy } from '../i18n/rasterWorkspace';
import { PrintProductionFields } from './PrintProductionFields';

interface Props {
  session: ImageEditingSession;
  draft: { perspective?: ScanCorners; vectorSvg?: string; recipe: ImageEditRecipe };
  size: ArtworkSize;
  preview: string;
  rasterWidthMm?: number;
  targetPpi: number;
  production?: PrintProductionSettings;
  onClose(): void;
}

export function ArtworkExportDialog({ session, draft, size, preview, production, rasterWidthMm, targetPpi, onClose }: Props) {
  const { locale } = useTranslation();
  const c = artworkExportCopy(locale), print = printProductionCopy(locale), copy = getImageEditingCopy(locale);
  const title = useId(), dialog = useRef<HTMLDialogElement>(null), active = useRef<AbortController | null>(null);
  const vector = draft.vectorSvg !== undefined;
  const raster = rasterWorkspaceCopy(locale);
  const [printWidth, setPrintWidth] = useState<number | ''>(() => rasterWidthMm ?? artworkMm(size).width);
  const [format, setFormat] = useState<ArtworkFormat>(vector ? 'svg' : 'png');
  const [ppi, setPpi] = useState<number | ''>(() => artworkPngSize(size.width, size.height, 300) ? 300 : 96);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [review, setReview] = useState<PreparedPressPackage>();
  const [initial] = useState(() => {
    const { manuscript } = useStudioStore.getState();
    const saved = production ?? (getAppliedPublicationTemplate(manuscript)?.style ?? manuscript.embeddedPublicationProfile?.publicationStyle)?.printProduction;
    try { return { settings: artworkPrintSettings(saved), reset: false }; }
    catch { return { settings: artworkPrintSettings(), reset: true }; }
  });
  const [settings, setSettings] = useState(initial.settings);
  const press = format === 'press', pdf = press || format === 'pdf', sampling = vector && format === 'png';
  const validWidth = Number(printWidth) >= .01 && Number(printWidth) <= Number.MAX_SAFE_INTEGER;
  const widthMm = !vector && validWidth ? Number(printWidth) : undefined;
  const mm = artworkMm(size, widthMm), png = sampling ? artworkPngSize(size.width, size.height, Number(ppi)) : size;
  const file = artworkFileName(session.visual.fileName, format);
  const paints = useMemo(() => press && draft.vectorSvg ? artworkPaints(draft.vectorSvg) : [], [draft.vectorSvg, press]);
  const missing = review?.report.settings.inks.filter(ink => ink.kind === 'spot' && !review.report.spotPlates.includes(ink.name));
  let problem = !png ? c.size : '';
  if (press) {
    if ([mm.width, mm.height].some(x => x < 20 - 1e-6 || x > 1200 + 1e-6)) problem = c.limits;
    try { validatePrintProductionSettings(settings); } catch { problem = print.invalid; }
  }
  if (pdf && !vector && !validWidth) problem = raster.invalid;
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { active.current?.abort(); element.close(); };
  }, []);
  function close() { active.current?.abort(); onClose(); }
  function change(next: PrintProductionSettings) { setSettings(next); setError(''); }
  function addInk(rgb: string) {
    let name = 'RGB ' + rgb.slice(1).toUpperCase();
    while (settings.inks.some(ink => ink.name === name)) name += '+';
    change({ ...settings, inks: [...settings.inks, { name, kind: 'process', sourceRgb: rgb,
      cmyk: rgbToCmykApproximation(rgb), overprint: false }] });
  }
  async function save() {
    if (active.current || problem) return;
    const controller = new AbortController(), { signal } = controller;
    active.current = controller;
    setBusy(true); setError('');
    let checkProcessor: (() => void) | undefined;
    function check() {
      signal.throwIfAborted();
      assertImageEditingSessionCurrent(session);
      checkProcessor?.();
    }
    try {
      check();
      let output: Blob;
      if (review) {
        const { pressArtifactProcessor } = await import('../services/printProductionExport');
        checkProcessor = pressArtifactProcessor(review.pdf).assertCurrent;
        check();
        output = await review.buildArchive(signal);
      } else {
        const artwork = await renderArtwork({ ...draft, sourceBytes: session.sourceBytes, sourceMediaType: session.sourceMediaType },
          format, Number(ppi), signal);
        check();
        if (!pdf) output = artwork;
        else {
          const document = await artworkPdfDocument(artwork, widthMm);
          check();
          if (press) {
            const [{ requestPressPackage }, { artworkPageSize }] = await Promise.all([
              import('../services/printProductionExport'), import('../services/pdfVectorPreview'),
            ]);
            check();
            const result = await requestPressPackage(document.html, settings, signal);
            check();
            if (!matchesArtworkPage(document.mm, result.report.pages)) { setError(c.mismatch); return; }
            const page = await artworkPageSize(result.pdf, signal);
            check();
            if (!page || !sameSize(document.mm, page)) { setError(c.mismatch); return; }
            setReview(result);
            dialog.current?.querySelector('.artwork-export-body')?.scrollTo(0, 0);
            return;
          }
          const [{ capturePublicationProcessor }, { renderPdfArtifact }, { artworkPageSize }] = await Promise.all([
            import('../services/publicationProcessor'), import('../services/vivliostylePdfApi'), import('../services/pdfVectorPreview'),
          ]);
          check();
          const processor = await capturePublicationProcessor(signal);
          checkProcessor = processor.assertCurrent;
          check();
          output = (await renderPdfArtifact(document.html, 'figure.pdf', signal, processor)).blob;
          check();
          const page = await artworkPageSize(output, signal);
          if (!page || !sameSize(document.mm, page)) {
            setError(c.mismatch); return;
          }
        }
      }
      check();
      const { saved } = await saveExportBlob(output, file, check);
      if (saved && !signal.aborted) close();
    } catch (reason) {
      if (!signal.aborted && !(reason instanceof Error && reason.name === 'AbortError')) {
        const key = reason instanceof Error ? reason.message : '';
        setError(press ? printProcessorFailure(print, key) ?? c.failed : c.failed);
      }
    } finally {
      active.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }
  const pixels = png && `${+png.width.toFixed(2)} × ${+png.height.toFixed(2)} px`;
  const paper = !vector && !validWidth ? '—' : `${+mm.width.toFixed(2)} × ${+mm.height.toFixed(2)} mm`;
  return <dialog ref={dialog} className="artwork-export" aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}>
    <header className="image-editor-header"><h2 id={title}><Download size={17} />{c.title}</h2></header>
    <div className="artwork-export-body">
      <div className="artwork-export-summary">
        <img src={preview} alt={copy.preview} />
        <div><strong>{file}</strong><p>{pdf ? paper : pixels}</p></div>
      </div>
      {review ? <section className="artwork-export-report" role="status">
        <h3>{print.reviewTitle}</h3>
        <PressEvidenceOverview report={review.report} />
        <dl className="print-production-summary">
          <dt>{print.standard}</dt><dd>{review.report.standard === 'pdfx-4' ? 'PDF/X-4' : 'PDF/X-1a:2001'}</dd>
          <dt>ICC · SHA-256</dt><dd>{review.report.iccSha256}</dd>
          <dt>{c.plates}</dt><dd>{review.report.spotPlates.join(', ') || c.none}</dd>
        </dl>
        {!!missing?.length && <p role="alert">{c.missing} — {missing.map(x => x.name).join(', ')}</p>}
      </section> : <fieldset disabled={busy}>
        <div className="artwork-export-options">
          <label>{c.format}<select value={format} onChange={e => { setError(''); setFormat(e.target.value as ArtworkFormat); }}>
            {vector && <option value="svg">SVG</option>}<option value="png">PNG</option>
            <option value="pdf">PDF</option><option value="press">{c.press}</option>
          </select></label>
          {pdf && !vector && <label>{raster.width}<input type="number" step="any" min={.01}
            value={printWidth} onChange={e => { setError(''); setPrintWidth(e.target.value === '' ? '' : e.target.valueAsNumber); }} /></label>}
          {sampling && <label>{c.ppi}<input type="number" min={36} max={1200} step={1} value={ppi}
            onChange={e => { setError(''); setPpi(e.target.value === '' ? '' : e.target.valueAsNumber); }} /></label>}
        </div>
        <p>{pdf ? c.processor : c.local}</p>
        {vector && !sampling && <p>{c.hidden}</p>}
        {pdf && <p>{vector ? c.page : raster.physical}</p>}
        {pdf && !vector && validWidth && <RasterPrintSize locale={locale} width={size.width}
          target={(press ? settings : initial.settings).preflightProfile?.minImageAxisDpi ?? targetPpi}
          placement={{ ...mm, ppi: size.width * 25.4 / mm.width }} />}
        {press && <fieldset className="print-production-panel">
          <legend>{print.title}</legend>
          {initial.reset && <p role="alert">{c.reset}</p>}
          {!!paints.length && <><p>{c.paints}</p>
            <div className="image-editor-actions">{paints.map(rgb => <button key={rgb} type="button" onClick={() => addInk(rgb)}
              disabled={settings.inks.length >= 32 || settings.inks.some(ink => ink.sourceRgb.toLowerCase() === rgb)}>
              <span className="artwork-export-chip" style={{ backgroundColor: rgb }} />{rgb}</button>)}</div></>}
          <PrintProductionFields mode="artwork" settings={settings} locale={locale} size={mm} disabled={busy} change={change} />
        </fieldset>}
      </fieldset>}
    </div>
    {(problem || error) && <div role="alert" className="image-editor-error">{problem || error}</div>}
    <footer className="image-editor-footer">
      <button type="button" onClick={close}>{copy.cancel}</button>
      {review && <button type="button" disabled={busy} onClick={() => { setReview(undefined); setError(''); }}>{c.back}</button>}
      <button className="image-editor-primary" type="button" disabled={busy || !!problem} onClick={() => void save()}>
        {busy ? c.busy : press && !review ? c.prepare : c.save}
      </button>
    </footer>
  </dialog>;
}
