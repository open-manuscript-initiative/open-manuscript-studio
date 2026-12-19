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

// Results do not carry row IDs. Use the same coordinates as the formatting
// refresh, including headers. Never pad a tall × wide union to a rectangle.
export function compareResults(previous: string[][], current: string[][]) {
  const counts = { added: 0, removed: 0, modified: 0, same: 0 };
  const changedRows = new Set<number>();
  const changedColumns = new Set<number>();
  const rows: ComparedCell[][] = [];
  let width = 0;
  for (let r = 0; r < Math.max(previous.length, current.length); r++) {
    const row: ComparedCell[] = [];
    const size = Math.max(previous[r]?.length ?? 0, current[r]?.length ?? 0);
    width = Math.max(width, size);
    for (let c = 0; c < size; c++) {
      const before = previous[r]?.[c], after = current[r]?.[c];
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
  return { rows, width, counts, changedRows, changedColumns };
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
