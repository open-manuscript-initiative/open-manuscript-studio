import './PrintProductionPanel.css';
import { useEffect, useState } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { externalizeActiveManuscriptAssets } from '../app/assetActions';
import { stageAppliedPublicationStyle } from '../app/publicationTemplateActions';
import { useTranslation } from '../i18n';
import { printProductionCopy } from '../i18n/printProduction';
import { PRINT_PAGE_FORMATS, cmykScreenPreview, defaultPrintProductionSettings, validatePrintProductionSettings, type PrintProductionSettings } from '../model/printProduction';
import { resolvePublicationProfile } from '../model/publicationProfile';
import { loadPublicationStyle } from '../services/publicationStyleExport';
import { buildPressHtml, requestPressPackage } from '../services/printProductionExport';
import type { PublicationArtifactSidecarInput } from '../services/publicationBuildSidecar';

export function PrintProductionPanel({ disabled, busy, onBusy, deliver }: {
  disabled: boolean; busy: boolean; onBusy: (busy: boolean) => void;
  deliver: (input: PublicationArtifactSidecarInput, message: string) => Promise<void>;
}) {
  const { locale } = useTranslation(); const c = printProductionCopy(locale);
  const manuscript = useStudioStore(s => s.manuscript);
  const style = loadPublicationStyle(manuscript);
  const [settings, setSettings] = useState<PrintProductionSettings>(() => style.printProduction ?? defaultPrintProductionSettings());
  const [error, setError] = useState('');
  const storedSettings = JSON.stringify(style.printProduction ?? defaultPrintProductionSettings());
  useEffect(() => { setSettings(JSON.parse(storedSettings) as PrintProductionSettings); setError(''); }, [storedSettings]);
  function change(next: PrintProductionSettings) {
    setSettings(next);
    try { validatePrintProductionSettings(next); stageAppliedPublicationStyle({ ...loadPublicationStyle(useStudioStore.getState().manuscript), printProduction: next }); setError(''); }
    catch { setError(c.invalid); }
  }
  function pageSize(width: number, height: number) {
    if (![width,height].every(x => Number.isFinite(x) && x >= 20 && x <= 1200)) return;
    const current = loadPublicationStyle(useStudioStore.getState().manuscript);
    stageAppliedPublicationStyle({ ...current, page: { ...current.page, width, height } });
  }
  const preset = PRINT_PAGE_FORMATS.find(f => Math.abs(f.width-style.page.width)<.05 && Math.abs(f.height-style.page.height)<.05)?.id ?? '';
  async function exportPress() {
    if (disabled) return;
    try { validatePrintProductionSettings(settings); } catch { setError(c.invalid); return; }
    onBusy(true); setError('');
    try {
      change(settings);
      await externalizeActiveManuscriptAssets();
      useStudioStore.getState().checkpoint('export');
      const committed = useStudioStore.getState().manuscript;
      const profile = resolvePublicationProfile(committed);
      const html = await buildPressHtml(committed, profile, settings);
      const result = await requestPressPackage(html, settings);
      const base = committed.title.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0,80) || 'publication';
      await deliver({ manuscript: committed, profile, artifact: result.blob, fileName: `${base}.${settings.standard}.zip`,
        format: 'custom', mediaType: 'application/zip', renderer: 'omi-print-production', rendererVersion: result.rendererVersion,
        rendererInput: { value: JSON.stringify({ html, settings }), mediaType: 'application/json' },
      }, c.ready);
    } catch (e) { setError(e instanceof Error ? e.message : c.invalid); }
    finally { onBusy(false); }
  }
  return <fieldset className="print-production-panel" disabled={disabled}>
    <legend>{c.title}</legend>
    <div className="studio-manuscript-fields">
      <label>{c.format}<select value={preset} onChange={e => { const f = PRINT_PAGE_FORMATS.find(x => x.id === e.target.value); if (f) pageSize(f.width,f.height); }}>
        <option value="">{c.custom}</option>{PRINT_PAGE_FORMATS.map(f => <option key={f.id} value={f.id}>{f.name} — {f.width} × {f.height} mm</option>)}
      </select></label>
      <label>{c.width}<input type="number" min={20} max={1200} step={.1} value={style.page.width} onChange={e => pageSize(e.target.valueAsNumber, style.page.height)} /></label>
      <label>{c.height}<input type="number" min={20} max={1200} step={.1} value={style.page.height} onChange={e => pageSize(style.page.width, e.target.valueAsNumber)} /></label>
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
    <h5>{c.inks}</h5><p className="studio-settings-hint">{c.help}</p>
    {settings.inks.map((ink,index) => <div key={index} className="print-production-ink studio-manuscript-fields">
      <label>{c.name}<input value={ink.name} maxLength={80} onChange={e => change({ ...settings, inks: settings.inks.map((x,i) => i === index ? { ...x, name: e.target.value } : x) })} /></label>
      <label>{c.source}<input type="color" value={ink.sourceRgb} onChange={e => change({ ...settings, inks: settings.inks.map((x,i) => i === index ? { ...x, sourceRgb: e.target.value } : x) })} /></label>
      <label>{c.kind}<select value={ink.kind} onChange={e => change({ ...settings, inks: settings.inks.map((x,i) => i === index ? { ...x, kind: e.target.value as 'process' | 'spot' } : x) })}><option value="process">{c.process}</option><option value="spot">{c.spot}</option></select></label>
      {(['C','M','Y','K'] as const).map((channel,j) => <label key={channel}>{channel} (%)<input type="number" min={0} max={100} value={ink.cmyk[j]} onChange={e => change({ ...settings, inks: settings.inks.map((x,i) => i === index ? { ...x, cmyk: x.cmyk.map((v,k) => k === j ? e.target.valueAsNumber : v) as typeof ink.cmyk } : x) })} /></label>)}
      <label className="print-production-check"><input type="checkbox" checked={ink.overprint} onChange={e => change({ ...settings, inks: settings.inks.map((x,i) => i === index ? { ...x, overprint: e.target.checked } : x) })} />{c.inkOverprint}</label>
      <span>{c.preview}: <span style={{ background: cmykScreenPreview(ink.cmyk), display: 'inline-block', width: '2em', height: '1em', border: '1px solid currentColor' }} /></span>
      <button type="button" onClick={() => change({ ...settings, inks: settings.inks.filter((_,i) => i !== index) })}>{c.remove}</button>
    </div>)}
    <button type="button" disabled={disabled || settings.inks.length >= 32} onClick={() => {
      const index = settings.inks.length;
      const color = Array.from({ length: 33 },(_,i) => '#' + (0xff0000-i*6553).toString(16).padStart(6,'0')).find(x => !settings.inks.some(ink => ink.sourceRgb.toLowerCase() === x)) ?? '#ff0000';
      let name = `Ink ${index+1}`; while (settings.inks.some(x => x.name === name)) name += '+';
      change({ ...settings, inks: [...settings.inks, { name, sourceRgb: color, kind: 'process', cmyk: [0,100,100,0], overprint: false }] });
    }}>{c.add}</button>
    <p className="studio-settings-hint">{c.validation}</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="studio-menu-primary-action" onClick={() => void exportPress()}>{busy ? c.preparing : c.export}</button>
  </fieldset>;
}
