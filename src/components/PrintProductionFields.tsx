import './PrintProductionPanel.css';
import { printProductionCopy } from '../i18n/printProduction';
import { PRINT_PAGE_FORMATS, cmykScreenPreview, rgbToCmykApproximation, defaultPrintProductionSettings, defaultPrintControlMarks, defaultPrintPreflightProfile, printScreeningForMethod, type PrintProductionSettings, type PrintScreening } from '../model/printProduction';

type PrintProductionFieldsProps = {
  locale: string;
  settings: PrintProductionSettings;
  size: { width: number; height: number };
} & ({ mode: 'live'; disabled: boolean; change: (next: PrintProductionSettings) => void; pageSize: (width: number, height: number) => void } | { mode: 'artwork'; disabled: boolean; change: (next: PrintProductionSettings) => void } | { mode: 'preview' });

/** Shared presentation only. Preview props cannot carry operational callbacks. */
export function PrintProductionFields(props: PrintProductionFieldsProps) {
  const { locale, settings, size } = props;
  const c = printProductionCopy(locale);
  const disabled = props.mode === 'preview' || props.disabled;
  const artwork = props.mode === 'artwork';
  const marks = settings.marks ?? defaultPrintControlMarks();
  const screening = settings.screening ?? printScreeningForMethod('printer-default');
  const preset = PRINT_PAGE_FORMATS.find(f => Math.abs(f.width-size.width)<.05 && Math.abs(f.height-size.height)<.05)?.id ?? '';
  const change = (next: PrintProductionSettings) => { if (props.mode !== 'preview' && !props.disabled) props.change(next); };
  const pageSize = (width: number, height: number) => { if (props.mode === 'live' && !props.disabled) props.pageSize(width,height); };
  return <>
    <div className="studio-manuscript-fields">
      {!artwork && <>
      <label>{c.format}<select value={preset} onChange={e => { const f = PRINT_PAGE_FORMATS.find(x => x.id === e.target.value); if (f) pageSize(f.width,f.height); }}>
        <option value="">{c.custom}</option>{PRINT_PAGE_FORMATS.map(f => <option key={f.id} value={f.id}>{f.name} — {f.width} × {f.height} mm</option>)}
      </select></label>
      <label>{c.width}<input type="number" min={20} max={1200} step={.1} value={Number.isFinite(size.width) ? size.width : ''} onChange={e => pageSize(e.target.valueAsNumber, size.height)} /></label>
      <label>{c.height}<input type="number" min={20} max={1200} step={.1} value={Number.isFinite(size.height) ? size.height : ''} onChange={e => pageSize(size.width, e.target.valueAsNumber)} /></label>
      </>}
      <label>{c.standard}<select value={settings.standard} onChange={e => change({ ...settings, standard: e.target.value as PrintProductionSettings['standard'] })}>
        <option value="pdfx-4">PDF/X-4 (ISO 15930-7)</option><option value="pdfx-1a">PDF/X-1a:2001 (ISO 15930-1)</option>
      </select></label>
      <label>{c.condition}<select value={settings.condition} onChange={e => change({ ...settings, condition: e.target.value as PrintProductionSettings['condition'] })}>
        <option value="fogra51">{c.coated}</option><option value="fogra52">{c.uncoated}</option><option value="fogra39">{c.legacy}</option><option value="printer-cmyk">{c.printer}</option>
      </select></label>
      <label>{c.intent}<select value={settings.intent} onChange={e => change({ ...settings, intent: e.target.value as PrintProductionSettings['intent'] })}>
        {(['relative','perceptual','absolute','saturation'] as const).map(x => <option key={x} value={x}>{c[x]}</option>)}
      </select></label>
      {!artwork && <label>{c.bleed}<input type="number" min={0} max={20} step={.1} value={settings.bleedMm} onChange={e => change({ ...settings, bleedMm: e.target.valueAsNumber })} /></label>}
      <label>{c.limit}<input type="number" min={100} max={400} value={settings.maxInkPercent} onChange={e => change({ ...settings, maxInkPercent: e.target.valueAsNumber })} /></label>
      <label>{c.overprint}<select value={settings.overprint} onChange={e => change({ ...settings, overprint: e.target.value as PrintProductionSettings['overprint'] })}>
        <option value="preserve">{c.preserve}</option><option value="knockout">{c.knockout}</option>
      </select></label>
    </div>
    <div className="print-production-basic-checks">
    {(['cropMarks','blackPointCompensation','preserveBlack'] as const).map((key,i) => artwork && key === 'cropMarks' ? null : <label key={key} className="print-production-check"><input type="checkbox" checked={settings[key]} onChange={e => change({ ...settings, [key]: e.target.checked })} />{[c.marks,c.bpc,c.black][i]}</label>)}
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
    {!artwork && <fieldset className="print-production-control-marks">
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
    </fieldset>}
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
  </>;
}

/** Synthetic and read-only; never mounts the live worker or manuscript container. */
export function PrintProductionWorkspacePreview({ locale }: { locale: string }) {
  const c = printProductionCopy(locale);
  const settings: PrintProductionSettings = {
    ...defaultPrintProductionSettings(),
    preflightProfile: defaultPrintPreflightProfile(),
    screening: printScreeningForMethod('am'),
    marks: defaultPrintControlMarks(),
    inks: [{name:'Sample ink',sourceRgb:'#003366',kind:'process',cmyk:rgbToCmykApproximation('#003366'),overprint:false}],
  };
  return <fieldset className="print-production-panel" data-service-workspace="prepress" disabled>
    <legend>{c.title}</legend>
    <PrintProductionFields mode="preview" locale={locale} settings={settings} size={{width:210,height:297}} />
    <p className="studio-settings-hint">{c.validation}</p>
    <button type="button" disabled>{c.previewAction}</button>
    <button type="button" disabled>{c.finalize}</button>
  </fieldset>;
}
