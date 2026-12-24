import type { RecordDifference } from './recordDifference';
import { publicText } from './publicValues';
import { chartRowIssue } from './chartRows';
import { parseReviewJson } from '../genealogy/parseReviewJson';
import { keyComparison, type KeyComparison } from './keyComparison';
import type { PublicProjection } from './review';

type Matrix = Exclude<PublicProjection, { kind: 'graph' }>;
export type OutputDifference = RecordDifference | {
  kind: 'matrix';
  chartTypeChanged: boolean;
  rowOrderOnly?: true;
  byKey?: KeyComparison;
  chartIssue?: NonNullable<ReturnType<typeof chartRowIssue>>;
  expectedRows: number;
  actualRows: number;
  expectedColumns: number;
  actualColumns: number;
  headings: number[];
  changedCells: number;
  positions: { row: number; column: number }[];
};

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

// Called after strict JSON parsing and closed-shape validation. Only row
// cells may contain numbers in this format. Scan JSON string tokens without
// interpreting their contents; collect numeric tokens in row-major order,
// independent of object member order, escaping or whitespace.
function numericCells(raw: string, rows: Matrix['rows']): Map<string, string> {
  const tokens: string[] = [];
  const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  for (let i = 0; i < raw.length;) {
    if (raw[i] === '"') {
      i++;
      while (i < raw.length) {
        const c = raw[i++];
        if (c === '\\') i++;
        else if (c === '"') break;
      }
    } else if (raw[i] === '-' || (raw[i] >= '0' && raw[i] <= '9')) {
      number.lastIndex = i;
      const match = number.exec(raw);
      if (!match) throw Error('Invalid numeric token');
      tokens.push(match[0]);
      i = number.lastIndex;
    } else i++;
  }
  const numbers = new Map<string, string>();
  let index = 0;
  rows.forEach((row, r) => row.forEach((value, c) => {
    if (typeof value === 'number') {
      const token = tokens[index++];
      if (token === undefined || !Object.is(Number(token), value)) throw Error('Invalid numeric token');
      numbers.set(r + '/' + c, token);
    }
  }));
  if (index !== tokens.length) throw Error('Invalid numeric token count');
  return numbers;
}

// The independent reviewer applies the same bounded public cell contract.
function publicCell(value: unknown): value is Matrix['rows'][number][number] {
  return value === null || typeof value === 'boolean' || typeof value === 'number' ||
    publicText(value, 500);
}

// A selected row has no reliable identity across edits. Count complete
// tuples instead, including repetitions. Only numbers use a nested array,
// so their original spelling cannot collide with a string cell.
function sameRowContents(before: Matrix['rows'], after: Matrix['rows'], tokens: Map<string, string>) {
  const key = (row: Matrix['rows'][number], index: number, current: boolean) =>
    JSON.stringify(row.map((value, c) => typeof value === 'number'
      ? [current ? tokens.get(index + '/' + c) : JSON.stringify(value)] : value));
  const counts = new Map<string, number>();
  before.forEach((row, i) => {
    const id = key(row, i, false);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  });
  for (const [i, row] of after.entries()) {
    const id = key(row, i, true), remaining = counts.get(id);
    if (!remaining) return false;
    if (remaining === 1) counts.delete(id);
    else counts.set(id, remaining - 1);
  }
  return counts.size === 0;
}

// Diagnostics run only after an exact byte mismatch. Never echo file contents,
// use a supplied label as a key or interpret a change as approval.
export function outputDifference(expected: Matrix, actual: Uint8Array,
  limits: { rows: number; columns: number }, mode: 'saved' | 'impact' = 'saved'): OutputDifference {
  const structure = { kind: 'structure' } as const;
  let file: unknown, raw: string;
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(actual);
    file = parseReviewJson(raw);
  } catch { return structure; }
  if (!fields(file, ['format', 'version', 'projection']) || file.format !== 'omi-public-project-resource' ||
      file.version !== '0.1.0') return structure;
  const chart = expected.kind === 'result-chart';
  const matrix = file.projection;
  if (!fields(matrix, chart ? ['kind', 'chartType', 'columns', 'rows'] : ['kind', 'columns', 'rows']) ||
      matrix.kind !== expected.kind || (chart && typeof matrix.chartType !== 'string')) return structure;
  const { columns, rows } = matrix;
  if (!Array.isArray(columns) || columns.length > limits.columns ||
      !Array.isArray(rows) || rows.length > limits.rows) return structure;
  const headings: number[] = [];
  for (const [i, column] of columns.entries()) {
    if (!fields(column, ['label', 'unit']) || typeof column.label !== 'string' || typeof column.unit !== 'string') return structure;
    const original = expected.columns[i];
    if (original && (original.label !== column.label || original.unit !== column.unit)) headings.push(i + 1);
  }
  if (!rows.every(row => Array.isArray(row) && row.length === columns.length && row.every(publicCell))) return structure;
  let actualNumbers: Map<string, string>;
  try { actualNumbers = numericCells(raw, rows); }
  catch { return structure; }
  const positions: { row: number; column: number }[] = [];
  let changedCells = 0;
  for (const [i, row] of rows.entries()) {
    for (const [j, value] of row.entries()) {
      const original = expected.rows[i]?.[j];
      const same = typeof original === 'number' && typeof value === 'number'
        ? JSON.stringify(original) === actualNumbers.get(i + '/' + j) : Object.is(original, value);
      if (i < expected.rows.length && j < expected.columns.length && !same) {
        changedCells++;
        if (positions.length < 10) positions.push({ row: i + 1, column: j + 1 });
      }
    }
  }
  const chartTypeChanged = chart && expected.chartType !== matrix.chartType;
  const expectedRows = expected.rows.length, expectedColumns = expected.columns.length;
  if (!chartTypeChanged && !headings.length && !changedCells && expectedRows === rows.length &&
      expectedColumns === columns.length) return { kind: 'encoding' };
  // Never infer column correspondence from headings in the supplied file.
  const comparable = !chartTypeChanged && !headings.length && expectedColumns === columns.length;
  const chartIssue = chart && comparable ? chartRowIssue(expected.chartType, rows) : undefined;
  return { kind: 'matrix', chartTypeChanged, headings, changedCells, positions,
    ...(chartIssue ? { chartIssue } : {}),
    ...(mode === 'impact' && comparable && !chartIssue && changedCells > 0 && expectedRows === rows.length &&
      sameRowContents(expected.rows, rows, actualNumbers) ? { rowOrderOnly: true as const } : {}),
    // An impact report must never hold the key labels or a closure over the live cells.
    ...(mode === 'saved' && comparable && !chartIssue ? { byKey: keyComparison(expected.columns, expected.rows, rows, actualNumbers) } : {}),
    expectedRows, actualRows: rows.length, expectedColumns, actualColumns: columns.length };
}
