import { parseReviewJson } from '../genealogy/parseReviewJson';
import { keyComparison, type KeyComparison } from './keyComparison';
import type { PublicProjection } from './review';

type Matrix = Exclude<PublicProjection, { kind: 'graph' }>;
export type OutputDifference = { kind: 'structure' } | { kind: 'encoding' } | {
  kind: 'matrix';
  chartTypeChanged: boolean;
  byKey?: KeyComparison;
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

// Diagnostics run only after an exact byte mismatch. Never echo file contents,
// use a supplied label as a key or interpret a change as approval.
export function outputDifference(expected: Matrix, actual: Uint8Array,
  limits: { rows: number; columns: number }): OutputDifference {
  const structure = { kind: 'structure' } as const;
  let file: unknown;
  try {
    file = parseReviewJson(new TextDecoder('utf-8', { fatal: true }).decode(actual));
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
  const positions: { row: number; column: number }[] = [];
  let changedCells = 0;
  for (const [i, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length !== columns.length) return structure;
    for (const [j, value] of row.entries()) {
      if (value !== null && typeof value === 'object') return structure;
      if (i < expected.rows.length && j < expected.columns.length && !Object.is(expected.rows[i][j], value)) {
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
  const comparable = !headings.length && expectedColumns === columns.length;
  return { kind: 'matrix', chartTypeChanged, headings, changedCells, positions,
    ...(comparable ? { byKey: keyComparison(expected.columns, expected.rows, rows) } : {}),
    expectedRows, actualRows: rows.length, expectedColumns, actualColumns: columns.length };
}
