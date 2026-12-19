import { useMemo, useState } from 'react';
import { ChartNoAxesCombined, FileOutput, Table2 } from 'lucide-react';
import type { CodeLanguage, CodeOutput } from '../../editor/codeDocument';
import type { codeEditorCopy } from '../../i18n/codeEditor';
import { getVisualElementsCopy } from '../../i18n/visualElements';
import type { OmiChartType } from '../../types/omi';
import { refreshVisualData, type DataVisual } from '../../model/refreshVisualData';
import type { CodeTarget } from './useCodeEditor';
import { ChartPreview } from '../ChartPreview';
import { chartLabels, chartResult, readDataOutput, tableResult } from './visualOutput';

interface Props {
  output: string;
  language: CodeLanguage;
  locale: string;
  copy: ReturnType<typeof codeEditorCopy>;
  insert?: (output: CodeOutput, includeSource: boolean, refreshId?: string) => void;
  destination?: CodeTarget;
}

function dimensions(data: DataVisual) {
  return data.cells.length + ' × ' + (data.cells[0]?.length ?? 0);
}

function description(data: DataVisual) {
  const name = (data.kind === 'chart' && data.title) || data.caption ||
    data.cells[0]?.slice(0, 3).map(cell => cell.slice(0, 36)).join(' · ') || '';
  return name.slice(0, 80) + ' (' + dimensions(data) + ')';
}

export function OutputView({ output, language, locale, copy, insert, destination }: Props) {
  const canInsertVisual = destination?.canInsertVisual;
  const targets = destination?.targets ?? [];
  const [targetId, setTargetId] = useState('');
  const target = targets.find(item => item.id === targetId);
  const previous = target?.data;
  const visual = useMemo(() => getVisualElementsCopy(locale), [locale]);
  const data = useMemo(() => readDataOutput(output, language), [output, language]);
  const [header, setHeader] = useState(data?.header ?? true);
  const [newType, setType] = useState<OmiChartType>(data?.chartType ?? 'bar');
  const type = previous?.kind === 'chart' ? previous.chartType : newType;
  const chart = useMemo(() => data && chartResult(data, header, type), [data, header, type]);
  const [newFormat, setFormat] = useState(() => !data || (insert && !canInsertVisual) ? 'text'
    : data.chartType && chart ? 'chart' : 'table');
  const format = previous?.kind ?? newFormat;
  const incoming = useMemo(() => format === 'chart' ? chart : format === 'table' && data ? tableResult(data, header) : output,
    [format, chart, data, header, output]);
  const result = useMemo(() => previous && incoming && typeof incoming !== 'string'
    ? refreshVisualData(previous, incoming) : incoming, [previous, incoming]);
  const Icon = format === 'chart' ? ChartNoAxesCombined : format === 'table' ? Table2 : FileOutput;
  const chartTypes = Object.keys(chartLabels) as OmiChartType[];
  const hint = type === 'scatter' ? copy.scatterHint
    : type === 'pie' || type === 'donut' ? copy.pieHint : copy.chartHint;

  return <>
    {data && (
      <div className="code-data-options">
        {!!targets.length && <label className="code-destination">
          {copy.destination}
          <select aria-label={copy.destination} value={targetId} onChange={event => setTargetId(event.target.value)}>
            <option value="">{copy.createNew}</option>
            {targets.map(({ id, data: item }, index) => (
              <option key={id} value={id}>
                {index + 1}. {item.kind === 'chart' ? visual.chart : visual.table} — {description(item)}
              </option>
            ))}
          </select>
        </label>}
        {!previous && <select aria-label={copy.format} value={format} onChange={event => setFormat(event.target.value)}>
          <option value="text">{copy.text}</option>
          <option value="table">{visual.table}</option>
          <option value="chart">{visual.chart}</option>
        </select>}
        {format !== 'text' && previous?.kind !== 'table' && <label>
          <input type="checkbox" checked={header} onChange={event => setHeader(event.target.checked)} />
          {copy.header}
        </label>}
        {format === 'chart' && (
          <select aria-label={visual.chartType} disabled={!!previous} value={type} onChange={event => setType(event.target.value as OmiChartType)}>
            {chartTypes.map(id => <option key={id} value={id}>{visual[chartLabels[id]]}</option>)}
          </select>
        )}
        {previous && result && typeof result !== 'string' && <small role="status">
          {copy.refreshHint} {dimensions(previous)} → {dimensions(result)}
        </small>}
      </div>
    )}
    {typeof result === 'string' ? <pre tabIndex={0}>{result}</pre> :
      <div className="code-data-preview" tabIndex={0}>
        {!result ? <p role="alert">{previous && incoming ? copy.conflict : hint}</p> : result.kind === 'chart' ? <>
          {result.title && <strong>{result.title}</strong>}
          <ChartPreview data={result} emptyLabel={visual.emptyChart} />
        </> : <>
          <table><tbody>{result.cells.slice(0, 30).map((row, i) => {
            const Cell = i < (result.headerRows ?? 0) ? 'th' : 'td';
            return <tr key={i}>{row.slice(0, 12).map((cell, j) => <Cell key={j}>{cell}</Cell>)}</tr>;
          })}</tbody></table>
          {(result.cells.length > 30 || result.cells[0]!.length > 12) && <small>{copy.previewLimit}</small>}
        </>}
        {result?.caption && <small>{result.caption}</small>}
      </div>}
    {insert && target && canInsertVisual && result && incoming && (
      <div className="code-output-actions">
        {destination?.block && <button type="button" onClick={() => insert(incoming, true, target.id)}>
          {format === 'table' ? copy.refreshBothTable : copy.refreshBothChart}
        </button>}
        <button type="button" onClick={() => insert(incoming, false, target.id)}>
          <Icon size={16} aria-hidden="true" />
          {format === 'table' ? copy.refreshTable : copy.refreshChart}
        </button>
      </div>
    )}
    {insert && !target && result && (typeof result === 'string' || canInsertVisual) && (
      <div className="code-output-actions">
        <button type="button" onClick={() => insert(result, false)}>
          <Icon size={16} aria-hidden="true" />
          {format === 'table' ? copy.insertTable : format === 'chart' ? copy.insertChart : copy.insertOutput}
        </button>
        <button type="button" onClick={() => insert(result, true)}>
          {format === 'table' ? copy.bothTable : format === 'chart' ? copy.bothChart : copy.insertBoth}
        </button>
      </div>
    )}
  </>;
}
