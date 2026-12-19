import { useMemo, useState } from 'react';
import { ChartNoAxesCombined, FileOutput, Table2 } from 'lucide-react';
import type { CodeLanguage, CodeOutput } from '../../editor/codeDocument';
import type { codeEditorCopy } from '../../i18n/codeEditor';
import { getVisualElementsCopy } from '../../i18n/visualElements';
import type { OmiChartType } from '../../types/omi';
import { ChartPreview } from '../ChartPreview';
import { chartLabels, chartResult, readDataOutput, tableResult } from './visualOutput';

interface Props {
  output: string;
  language: CodeLanguage;
  locale: string;
  copy: ReturnType<typeof codeEditorCopy>;
  insert?: (output: CodeOutput, includeSource: boolean) => void;
  canInsertVisual?: boolean;
}

export function OutputView({ output, language, locale, copy, insert, canInsertVisual }: Props) {
  const visual = useMemo(() => getVisualElementsCopy(locale), [locale]);
  const data = useMemo(() => readDataOutput(output, language), [output, language]);
  const [header, setHeader] = useState(data?.header ?? true);
  const [type, setType] = useState<OmiChartType>(data?.chartType ?? 'bar');
  const chart = useMemo(() => data && chartResult(data, header, type), [data, header, type]);
  const [format, setFormat] = useState(() => !data || (insert && !canInsertVisual) ? 'text'
    : data.chartType && chart ? 'chart' : 'table');
  const result = format === 'chart' ? chart : format === 'table' && data ? tableResult(data, header) : output;
  const Icon = format === 'chart' ? ChartNoAxesCombined : format === 'table' ? Table2 : FileOutput;
  const chartTypes = Object.keys(chartLabels) as OmiChartType[];
  const hint = type === 'scatter' ? copy.scatterHint
    : type === 'pie' || type === 'donut' ? copy.pieHint : copy.chartHint;

  return <>
    {data && (
      <div className="code-data-options">
        <select aria-label={copy.format} value={format} onChange={event => setFormat(event.target.value)}>
          <option value="text">{copy.text}</option>
          <option value="table">{visual.table}</option>
          <option value="chart">{visual.chart}</option>
        </select>
        {format !== 'text' && <label>
          <input type="checkbox" checked={header} onChange={event => setHeader(event.target.checked)} />
          {copy.header}
        </label>}
        {format === 'chart' && (
          <select aria-label={visual.chartType} value={type} onChange={event => setType(event.target.value as OmiChartType)}>
            {chartTypes.map(id => <option key={id} value={id}>{visual[chartLabels[id]]}</option>)}
          </select>
        )}
      </div>
    )}
    {typeof result === 'string' ? <pre tabIndex={0}>{result}</pre> :
      <div className="code-data-preview" tabIndex={0}>
        {!result ? <p>{hint}</p> : result.kind === 'chart' ? <>
          {result.title && <strong>{result.title}</strong>}
          <ChartPreview data={result} emptyLabel={visual.emptyChart} />
        </> : <>
          <table><tbody>{result.cells.slice(0, 30).map((row, i) => {
            const Cell = header && i === 0 ? 'th' : 'td';
            return <tr key={i}>{row.slice(0, 12).map((cell, j) => <Cell key={j}>{cell}</Cell>)}</tr>;
          })}</tbody></table>
          {(result.cells.length > 30 || result.cells[0]!.length > 12) && <small>{copy.previewLimit}</small>}
        </>}
        {result?.caption && <small>{result.caption}</small>}
      </div>}
    {insert && result && (typeof result === 'string' || canInsertVisual) && (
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
