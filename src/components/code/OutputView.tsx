import { CodeOutputActions } from './CodeOutputActions';
import { useMemo, useState } from 'react';
import { ChartNoAxesCombined, FileOutput, Table2 } from 'lucide-react';
import type { CodeLanguage, CodeOutput } from '../../editor/codeDocument';
import type { codeEditorCopy } from '../../i18n/codeEditor';
import { getVisualElementsCopy } from '../../i18n/visualElements';
import type { OmiChartType } from '../../types/omi';
import { refreshVisualData } from '../../model/refreshVisualData';
import type { CodeTarget } from './useCodeEditor';
import { ChartPreview } from '../ChartPreview';
import { dimensions, ResultOptions } from './ResultLinks';
import { chartLabels, chartResult, readDataOutput, tableResult } from './visualOutput';

interface Props {
  output: string;
  runText?: () => string;
  language: CodeLanguage;
  locale: string;
  copy: ReturnType<typeof codeEditorCopy>;
  insert?: (output: CodeOutput, includeSource: boolean, refreshId?: string, linkSource?: boolean) => void;
  destination?: CodeTarget;
}

export function OutputView({ output, runText, language, locale, copy, insert, destination }: Props) {
  const canInsertVisual = destination?.canInsertVisual;
  const targets = destination?.targets ?? [];
  const visual = useMemo(() => getVisualElementsCopy(locale), [locale]);
  const data = useMemo(() => readDataOutput(output, language), [output, language]);
  const [chosenId, setChosenId] = useState<string>();
  const [linkSource, setLinkSource] = useState(true);
  const targetId = chosenId ?? destination?.preferredId ?? targets.find(item => item.linked)?.id ?? '';
  const target = data ? targets.find(item => item.id === targetId) : undefined;
  const previous = target?.data;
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
          <select aria-label={copy.destination} value={targetId} onChange={event => setChosenId(event.target.value)}>
            <option value="">{copy.createNew}</option>
            <ResultOptions targets={targets} locale={locale} />
          </select>
        </label>}
        {!previous && <select aria-label={copy.format} value={format} onChange={event => setFormat(event.target.value)}>
          <option value="text">{copy.text}</option>
          <option value="table">{visual.table}</option>
          <option value="chart">{visual.chart}</option>
        </select>}
        {format !== 'text' && previous?.kind !== 'table' && !data?.functionPlot && <label>
          <input type="checkbox" checked={header} onChange={event => setHeader(event.target.checked)} />
          {copy.header}
        </label>}
        {format === 'chart' && !data?.functionPlot && (
          <select aria-label={visual.chartType} disabled={!!previous} value={type} onChange={event => setType(event.target.value as OmiChartType)}>
            {chartTypes.map(id => <option key={id} value={id}>{visual[chartLabels[id]]}</option>)}
          </select>
        )}
        {insert && canInsertVisual && !target && format !== 'text' && (!destination?.block || destination.sourceId) && (
          <label><input type="checkbox" checked={linkSource} onChange={event => setLinkSource(event.target.checked)} />
            {destination?.sourceId ? copy.linkNew : copy.linkBoth}
          </label>
        )}
        {target?.linked && <small className="code-suggested" role="status">{copy.suggested}</small>}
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
    <CodeOutputActions locale={locale} output={output} runText={runText}
      current={destination?.workspace?.current}
      visual={result && incoming && typeof incoming !== 'string' ? incoming : undefined} />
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
        <button type="button" onClick={() => insert(result, false, undefined, !!destination?.sourceId && linkSource)}>
          <Icon size={16} aria-hidden="true" />
          {format === 'table' ? copy.insertTable : format === 'chart' ? copy.insertChart : copy.insertOutput}
        </button>
        <button type="button" onClick={() => insert(result, true, undefined, linkSource && (!destination?.block || !!destination.sourceId))}>
          {format === 'table' ? copy.bothTable : format === 'chart' ? copy.bothChart : copy.insertBoth}
        </button>
      </div>
    )}
  </>;
}
