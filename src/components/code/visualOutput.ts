import { samplePlot, validPlotCells } from '../../model/functionPlot';
import { MAX_TABLE_CELLS, parseChartNumber, parseDelimitedTable, strictChartNumber } from '../../model/visualBlocks';
import type { OmiChartBlockData, OmiChartType, OmiTableBlockData } from '../../types/omi';
import { manuscriptOutput, type CodeLanguage } from '../../editor/codeDocument';

export const chartLabels = {
  bar: 'chartBar', line: 'chartLine', pie: 'chartPie', scatter: 'chartScatter',
  'horizontal-bar': 'chartHorizontal', 'stacked-bar': 'chartStacked', 'stacked-100': 'chartStacked100',
  area: 'chartArea', donut: 'chartDonut', radar: 'chartRadar',
} as const satisfies Record<OmiChartType, string>;

export interface DataOutput {
  cells: string[][];
  header: boolean;
  chartType?: OmiChartType;
  functionPlot?: OmiChartBlockData['functionPlot'];
  title?: string;
  caption?: string;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function scalar(value: unknown) {
  if (value === null) return '';
  if (typeof value === 'string') return manuscriptOutput(value);
  if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return String(value);
  throw new Error('Not a cell');
}

// Reconstruct a rectangular matrix from scalar values only. Never spread a
// guest object into a block, style, rich-text document or editor attributes.
function jsonData(value: unknown): DataOutput | undefined {
  const descriptor = record(value) ? value : undefined;
  if (descriptor?.kind === 'plot') {
    const sample = samplePlot(descriptor);
    if (!sample) return;
    return {
      ...sample, header: true, chartType: 'line',
      title: typeof descriptor.title === 'string' ? manuscriptOutput(descriptor.title) : undefined,
      caption: typeof descriptor.caption === 'string' ? manuscriptOutput(descriptor.caption) : undefined,
    };
  }
  if (descriptor && descriptor.kind !== 'chart' && descriptor.kind !== 'table') return;
  const rows = descriptor ? descriptor.cells : value;
  if (!Array.isArray(rows) || !rows.length) return;
  const first = rows[0];
  let cells: string[][];
  if (Array.isArray(first)) {
    if (!first.length || rows.length * first.length > MAX_TABLE_CELLS ||
        !rows.every(row => Array.isArray(row) && row.length === first.length)) return;
    cells = rows.map(row => row.map(scalar));
  } else if (record(first)) {
    const keys = Object.keys(first);
    if (!keys.length || keys.length * (rows.length + 1) > MAX_TABLE_CELLS ||
        !rows.every(row => record(row) && Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key)))) return;
    cells = [keys.map(scalar), ...rows.map(row => keys.map(key => scalar(row[key])))];
  } else return;
  const type = descriptor?.chartType;
  const chartType = descriptor?.kind === 'chart' && (type === undefined || (typeof type === 'string' && Object.hasOwn(chartLabels, type)))
    ? (type ?? 'bar') as OmiChartType : undefined;
  return {
    cells, chartType,
    header: record(first) || (descriptor?.headerRows !== 0 && (descriptor?.headerRows === 1 || !!chartType || inferHeader(cells))),
    title: typeof descriptor?.title === 'string' ? manuscriptOutput(descriptor.title) : undefined,
    caption: typeof descriptor?.caption === 'string' ? manuscriptOutput(descriptor.caption) : undefined,
  };
}

function numeric(value: string) {
  return strictChartNumber(value) !== undefined;
}

function inferHeader(cells: string[][]) {
  const first = cells[0]!;
  return cells.length > 1 && !(first.length === 1 ? first : first.slice(1)).some(numeric);
}

export function readDataOutput(output: string, language: CodeLanguage): DataOutput | undefined {
  try {
    const first = output.trimStart()[0];
    if (language !== 'sql' && (first === '[' || first === '{')) return jsonData(JSON.parse(output));
    const cells = parseDelimitedTable(manuscriptOutput(output), language === 'sql' ? ',' : undefined, true);
    if (cells.length < 2 || (language !== 'sql' && cells[0]!.length < 2)) return;
    return { cells, header: language === 'sql' || inferHeader(cells) };
  } catch {
    // Malformed or oversized data stays available as plain text.
    return;
  }
}

// ProseMirror distinguishes an absent attribute from one set to undefined.
// Use the JSON shape up front so autosave cannot invalidate an open editor.
function resultCaption(data: DataOutput) {
  return data.caption === undefined ? {} : { caption: data.caption };
}

export function tableResult(data: DataOutput, header: boolean): OmiTableBlockData {
  return { kind: 'table', headerRows: header ? 1 : 0, cells: data.cells, ...resultCaption(data) };
}

export function chartResult(data: DataOutput, header: boolean, type: OmiChartType): OmiChartBlockData | undefined {
  if (data.functionPlot) {
    if (type !== 'line' || !header || !validPlotCells(data.functionPlot, data.cells)) return;
    return { kind: 'chart', chartType: type, cells: data.cells, functionPlot: data.functionPlot,
      ...resultCaption(data), ...(data.title === undefined ? {} : { title: data.title }) };
  }
  const width = data.cells[0]!.length;
  const rows = header ? data.cells.slice(1) : data.cells;
  if (width < 2 || !rows.length || (rows.length + 1) * width > MAX_TABLE_CELLS) return;
  // The chart renderer would otherwise treat missing or unparseable values as zero.
  if (!rows.every(row => row.slice(1).every(numeric))) return;
  const cells = header ? data.cells : [data.cells[0]!.map((_, i) => String(i + 1)), ...rows];
  if (type === 'pie' || type === 'donut') {
    if (width !== 2 || rows.some(row => parseChartNumber(row[1]!) < 0) || !rows.some(row => parseChartNumber(row[1]!) > 0)) return;
  }
  const labels = { ...resultCaption(data), ...(data.title === undefined ? {} : { title: data.title }) };
  if (type === 'scatter') {
    // Studio uses a label column followed by X and Y.
    if (width === 2 && rows.every(row => numeric(row[0]!)) && cells.length * 3 <= MAX_TABLE_CELLS) {
      return { kind: 'chart', chartType: type, cells: cells.map((row, i) => [i ? String(i) : '', ...row]),
        ...labels };
    }
    if (width !== 3) return;
  }
  return { kind: 'chart', chartType: type, cells, ...labels };
}
