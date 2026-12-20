import { useMemo, useState } from 'react';
import { plotCopy } from '../i18n/functionPlot';
import { readPlot, samplePlot } from '../model/functionPlot';
import type { OmiChartBlockData } from '../types/omi';
import { ChartPreview } from './ChartPreview';
import './FunctionPlotEditor.css';

interface Props {
  locale: string;
  initial?: OmiChartBlockData;
  code?: boolean;
  disabled?: boolean;
  onApply: (chart: OmiChartBlockData) => void;
}

const presets = [
  { expressions: 'sin(x)\ncos(x)', xMin: '-6.28', xMax: '6.28', yMin: '', yMax: '' },
  { expressions: 'x^2', xMin: '-3', xMax: '3', yMin: '', yMax: '' },
  { expressions: '1/x', xMin: '-5', xMax: '5', yMin: '-5', yMax: '5' },
];
function number(text: string) {
  return text.trim() ? Number(text.replace(',', '.')) : NaN;
}

export function FunctionPlotEditor({ locale, initial, code, disabled, onApply }: Props) {
  const copy = plotCopy(locale);
  const [form, set] = useState(() => {
    const plot = readPlot(initial?.functionPlot);
    return {
      ...(plot ? { expressions: plot.expressions.join('\n'), xMin: String(plot.xMin), xMax: String(plot.xMax),
        yMin: String(plot.yMin ?? ''), yMax: String(plot.yMax ?? '') } : presets[0]!),
      xLabel: plot?.xLabel ?? 'x', yLabel: plot?.yLabel ?? 'y',
    };
  });
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const sample = useMemo(() => samplePlot({
    expressions: form.expressions.split('\n').filter(s => s.trim()),
    xMin: number(form.xMin), xMax: number(form.xMax),
    yMin: form.yMin.trim() ? number(form.yMin) : undefined, yMax: form.yMax.trim() ? number(form.yMax) : undefined,
    xLabel: form.xLabel, yLabel: form.yLabel,
  }), [form]);
  const chart: OmiChartBlockData | undefined = sample && {
    kind: 'chart', chartType: 'line', ...initial, ...sample,
    ...(title.trim() ? { title: title.trim() } : {}), ...(caption.trim() ? { caption: caption.trim() } : {}),
  };
  return <section className="omi-plot-editor" aria-label={copy.plot}>
    <div>
      <div className="omi-plot-presets">{presets.map(preset =>
        <button type="button" key={preset.expressions} onClick={() => set({ ...form, ...preset })}>
          {preset.expressions.replace(/\r\n?|\n/g, ', ')}
        </button>)}</div>
      <label>{copy.expressions}<textarea rows={3} spellCheck={false} maxLength={520} value={form.expressions}
        onChange={event => set({ ...form, expressions: event.target.value })} /></label>
      <small>{copy.help}</small>
      <small>{'+ - * / ^ ( ) π e · sin cos tan asin acos atan sqrt abs exp ln log log10'}</small>
      <div className="omi-plot-fields">
        {(['xMin', 'xMax', 'yMin', 'yMax', 'xLabel', 'yLabel'] as const).map(key =>
          <label key={key}>{key === 'xLabel' ? copy.x : key === 'yLabel' ? copy.y : key}
            <input maxLength={40} value={form[key]} placeholder={key === 'yMin' || key === 'yMax' ? copy.auto : ''}
              onChange={event => set({ ...form, [key]: event.target.value })} />
          </label>)}
        {!initial && <>
          <label>{copy.title}<input value={title} onChange={event => setTitle(event.target.value)} /></label>
          <label>{copy.caption}<input value={caption} onChange={event => setCaption(event.target.value)} /></label>
        </>}
      </div>
    </div>
    <div>
      {chart ? <ChartPreview data={chart} emptyLabel={copy.invalid} /> : <p role="alert">{copy.invalid}</p>}
      <small>{copy.note}</small>
      <button type="button" disabled={disabled || !chart} onClick={() => chart && onApply(chart)}>
        {code ? copy.code : initial ? copy.apply : copy.insert}
      </button>
    </div>
  </section>;
}
