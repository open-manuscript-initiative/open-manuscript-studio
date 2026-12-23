import { pairRows } from '../../model/resultComparison';
import type { PublicTable } from './review';

type Change = { approved?: number; saved?: number; reordered: boolean; columns: number[] };
export type RowComparison =
  | { kind: 'blank' | 'duplicate'; side: 'approved' | 'saved'; row: number }
  | { kind: 'compared'; added: number; removed: number; reordered: number; modified: number; changes: Change[] };

export interface KeyComparison {
  labels: string[];
  compare: (columns: readonly number[]) => RowComparison;
}

// Called only for a structurally checked matrix with the same columns and
// units. Never include a key or cell value in the diagnostic result.
export function keyComparison(approved: PublicTable['columns'], before: PublicTable['rows'],
  after: PublicTable['rows'], actualNumbers?: ReadonlyMap<string, string>): KeyComparison {
  const width = approved.length;
  // Encode typed values before pairing. Numeric spellings in saved JSON
  // are significant even when JavaScript rounds them to the same number.
  // Leave empty keys empty so pairRows still rejects ambiguity.
  const comparable = (rows: PublicTable['rows'], numbers?: ReadonlyMap<string, string>) =>
    rows.map((row, r) => row.map((value, c) =>
      value === null || (typeof value === 'string' && !value.trim()) ? value :
        JSON.stringify([typeof value, typeof value === 'number'
          ? numbers?.get(r + '/' + c) ?? JSON.stringify(value) : value])));
  const left = comparable(before), right = comparable(after, actualNumbers);
  return {
    labels: approved.map(({ label, unit }) => unit ? label + ' [' + unit + ']' : label),
    compare(columns) {
      if (!columns.length || columns.length > width || new Set(columns).size !== columns.length ||
          columns.some(i => !Number.isInteger(i) || i < 0 || i >= width)) throw Error('Invalid comparison key');
      const { pairs, issue } = pairRows(left, right, { columns, headerRows: 0 });
      if (issue) return { kind: issue.reason, side: issue.side === 'previous' ? 'approved' : 'saved', row: issue.row + 1 };

      // Compare ranks among common keys only. A single inserted or deleted
      // row must not flag every following row as reordered.
      const originalOrder = pairs.flatMap(pair => pair.before !== undefined && pair.after !== undefined
        ? [pair.before] : []).sort((a, b) => a - b);
      let index = 0, added = 0, removed = 0, reordered = 0, modified = 0;
      const changes: Change[] = [];
      for (const { before: i, after: j } of pairs) {
        if (i === undefined && j !== undefined) {
          added++;
          changes.push({ saved: j + 1, reordered: false, columns: [] });
        } else if (i !== undefined && j === undefined) {
          removed++;
          changes.push({ approved: i + 1, reordered: false, columns: [] });
        } else if (i !== undefined && j !== undefined) {
          const moved = originalOrder[index++] !== i;
          const changed = left[i].flatMap((value, c) => Object.is(value, right[j][c]) ? [] : [c + 1]);
          if (moved) reordered++;
          if (changed.length) modified++;
          if (moved || changed.length) changes.push({ approved: i + 1, saved: j + 1, reordered: moved, columns: changed });
        }
      }
      return { kind: 'compared', added, removed, reordered, modified, changes };
    },
  };
}
