import { strictChartNumber } from './visualBlocks';

export type CellChange = 'added' | 'removed' | 'modified' | 'same';

export interface ComparedCell {
  row: number;
  column: number;
  before?: string;
  after?: string;
  change: CellChange;
}

export function cellChange(before?: string, after?: string): CellChange {
  if (before === after) return 'same';
  if (before === undefined) return 'added';
  return after === undefined ? 'removed' : 'modified';
}

interface RowPair { before?: number; after?: number }
interface KeySelection { columns: readonly number[]; headerRows: number }
interface KeyIssue { side: 'previous' | 'current'; row: number; reason: 'duplicate' | 'blank' }

// Exported matrices can also contain typed values. Keep JSON scalar types
// distinct when building a key, including zero and false as valid identifiers.
type KeyRows = readonly (readonly (string | number | boolean | null)[])[];
function indexKeys(cells: KeyRows, key: KeySelection, side: KeyIssue['side']):
  { index: Map<string, number> } | { issue: KeyIssue } {
  const index = new Map<string, number>();
  for (let row = key.headerRows; row < cells.length; row++) {
    const parts = key.columns.map(c => cells[row][c]);
    // Tuple encoding keeps delimiters inside a component unambiguous.
    const value = JSON.stringify(parts);
    // Preserve case, whitespace and leading zeros in identifiers.
    const reason = parts.some(part => part == null || (typeof part === 'string' && !part.trim())) ? 'blank' : index.has(value) ? 'duplicate' : undefined;
    if (reason) return { issue: { side, row, reason } };
    index.set(value, row);
  }
  return { index };
}

// Keep headings positional. Follow current data order, then list deleted
// keys in their original order. Never guess a pairing for ambiguous keys.
export function pairRows(previous: KeyRows, current: KeyRows, key?: KeySelection): {
  pairs: RowPair[]; issue?: KeyIssue;
} {
  const pairs: RowPair[] = [];
  const count = Math.max(previous.length, current.length);
  const headings = key ? Math.min(count, key.headerRows) : count;
  for (let row = 0; row < headings; row++) {
    pairs.push({ before: previous[row] ? row : undefined, after: current[row] ? row : undefined });
  }
  if (!key) return { pairs };
  const old = indexKeys(previous, key, 'previous');
  if ('issue' in old) return { pairs: [], issue: old.issue };
  const live = indexKeys(current, key, 'current');
  if ('issue' in live) return { pairs: [], issue: live.issue };
  for (const [value, after] of live.index) pairs.push({ before: old.index.get(value), after });
  for (const [value, before] of old.index) if (!live.index.has(value)) pairs.push({ before });
  return { pairs };
}

export function compareResults(previous: string[][], current: string[][], key?: KeySelection) {
  const { pairs, issue } = pairRows(previous, current, key);
  // A native preview retains its original category order. Map each of its
  // point coordinates back to the same pair as the matrix and bar view.
  const previousRows: number[] = [], currentRows: number[] = [];
  const counts = { added: 0, removed: 0, modified: 0, same: 0 };
  const changedRows = new Set<number>();
  const changedColumns = new Set<number>();
  const rows: ComparedCell[][] = [];
  let width = 0;
  for (const [r, pair] of pairs.entries()) {
    if (pair.before !== undefined) previousRows[pair.before] = r;
    if (pair.after !== undefined) currentRows[pair.after] = r;
    const old = pair.before === undefined ? undefined : previous[pair.before];
    const live = pair.after === undefined ? undefined : current[pair.after];
    const row: ComparedCell[] = [];
    const size = Math.max(old?.length ?? 0, live?.length ?? 0);
    width = Math.max(width, size);
    for (let c = 0; c < size; c++) {
      const before = old?.[c], after = live?.[c];
      const change = cellChange(before, after);
      counts[change]++;
      if (change !== 'same') {
        changedRows.add(r);
        changedColumns.add(c);
      }
      row.push({ row: r, column: c, before, after, change });
    }
    rows.push(row);
  }
  return { rows, width, counts, changedRows, changedColumns, key, issue, pairs, previousRows, currentRows };
}

export type ResultComparison = ReturnType<typeof compareResults>;

// A chart comparison uses raw data, including both scatter coordinates and
// values beyond the manuscript preview. Missing and non-numeric cells have
// no bar, whereas zero gets a mark at the baseline.
export function compareChart(diff: ResultComparison) {
  let min = 0, max = 0;
  const points = diff.rows.slice(1).flatMap(row => row.slice(1).map(cell => {
    const category = row[0];
    const series = diff.rows[0][cell.column];
    const before = strictChartNumber(cell.before), after = strictChartNumber(cell.after);
    min = Math.min(min, before ?? 0, after ?? 0);
    max = Math.max(max, before ?? 0, after ?? 0);
    const change = cell.change === 'same' && (category.change !== 'same' || series.change !== 'same')
      ? 'modified' : cell.change;
    return { cell, category, series, before, after, change };
  }));
  // Normalize first so even two opposing near-limit values have finite positions.
  const extent = Math.max(Math.abs(min), Math.abs(max)) || 1;
  const position = (value: number) => min === max ? 50 :
    100 * (value / extent - min / extent) / (max / extent - min / extent);
  return { points, position, min, max };
}
