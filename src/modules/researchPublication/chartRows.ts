import { strictChartNumber } from '../../model/visualBlocks';
import type { OmiChartType } from '../../types/omi';

type ChartIssue =
  | { kind: 'emptyChart' | 'noPositiveSector' }
  | { kind: 'invalidChartLabel' | 'invalidChartNumber' | 'negativeSector'; row: number; column: number };

// Both callers have checked the chart type, width and public cell bounds.
// Inspect the whole projection, regardless of filtering or the visible page.
// Only one-based public coordinates can leave this check.
export function chartRowIssue(type: OmiChartType, rows: readonly (readonly unknown[])[]): ChartIssue | undefined {
  if (!rows.length) return { kind: 'emptyChart' };
  const sector = type === 'pie' || type === 'donut';
  let positive = false;
  for (const [i, row] of rows.entries()) {
    if (typeof row[0] !== 'string') return { kind: 'invalidChartLabel', row: i + 1, column: 1 };
    for (let j = 1; j < row.length; j++) {
      const cell = row[j];
      const value = typeof cell === 'string' && (!cell.includes(',') || /^[+-]?\d+,\d{1,2}$/.test(cell.trim()))
        ? strictChartNumber(cell) : undefined;
      if (value === undefined) return { kind: 'invalidChartNumber', row: i + 1, column: j + 1 };
      if (sector && value < 0) return { kind: 'negativeSector', row: i + 1, column: j + 1 };
      if (value > 0) positive = true;
    }
  }
  if (sector && !positive) return { kind: 'noPositiveSector' };
}
