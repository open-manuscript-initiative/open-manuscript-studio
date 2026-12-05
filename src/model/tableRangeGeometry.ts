import type { OmiTableBlockData, OmiTableCellMerge, OmiTableRowSplitPolicy } from '../types/omi';
import { tableColumnWidths, tableHeaderRows, tableMergeLayout, pruneTableRowSplitOverrides, type TableCellPosition } from './tableLayout';

function bounds(table: OmiTableBlockData, start: TableCellPosition, end: TableCellPosition) {
  if (![start.row, start.column, end.row, end.column].every(Number.isSafeInteger)) return;
  const top = Math.min(start.row, end.row), bottom = Math.max(start.row, end.row);
  const left = Math.min(start.column, end.column), right = Math.max(start.column, end.column);
  if (top < 0 || left < 0 || bottom >= table.cells.length) return;
  for (let row = top; row <= bottom; row++) if (right >= (table.cells[row]?.length ?? 0)) return;
  return { top, bottom, left, right };
}

type Bounds = NonNullable<ReturnType<typeof bounds>>;
function intersects(merge: OmiTableCellMerge, range: Bounds) {
  return merge.row <= range.bottom && merge.row + merge.rowSpan - 1 >= range.top &&
    merge.column <= range.right && merge.column + merge.colSpan - 1 >= range.left;
}
function contained(merge: OmiTableCellMerge, range: Bounds) {
  return merge.row >= range.top && merge.row + merge.rowSpan - 1 <= range.bottom &&
    merge.column >= range.left && merge.column + merge.colSpan - 1 <= range.right;
}

/** Never hide nonempty cells or rich-cell payloads (including note/citation
 * atoms that have no plain-text representation). Never cross a header boundary
 * or split an intersected merge implicitly. Preserve all cell metadata. */
export function mergeTableRectangle(table: OmiTableBlockData, start: TableCellPosition, end: TableCellPosition): OmiTableBlockData | undefined {
  const range = bounds(table, start, end);
  if (!range || (range.top === range.bottom && range.left === range.right)) return;
  const headers = tableHeaderRows(table.cells, table.headerRows);
  if (range.top < headers && range.bottom >= headers) return;
  const layout = tableMergeLayout(table.cells, table.cellMerges, headers);
  if (layout.merges.length !== (table.cellMerges?.length ?? 0)) return;
  const inside = layout.merges.filter(merge => intersects(merge, range));
  if (inside.some(merge => !contained(merge, range))) return;
  if (inside.length === 1 && inside[0]!.row === range.top && inside[0]!.column === range.left &&
      inside[0]!.rowSpan === range.bottom - range.top + 1 && inside[0]!.colSpan === range.right - range.left + 1) return;
  for (let row = range.top; row <= range.bottom; row++) {
    for (let column = range.left; column <= range.right; column++) {
      if (row === range.top && column === range.left) continue;
      if (table.cells[row]![column] !== '' || table.cellContent?.[row + ':' + column] !== undefined) return;
    }
  }
  const cellMerges = [...layout.merges.filter(merge => !intersects(merge, range)), {
    row: range.top, column: range.left, rowSpan: range.bottom - range.top + 1, colSpan: range.right - range.left + 1,
  }];
  if (tableMergeLayout(table.cells, cellMerges, headers).merges.length !== cellMerges.length) return;
  return { ...table, cellMerges };
}

/** Split only whole merged cells inside the explicit selection. */
export function splitTableRectangle(table: OmiTableBlockData, start: TableCellPosition, end: TableCellPosition): OmiTableBlockData | undefined {
  const range = bounds(table, start, end);
  if (!range) return;
  const layout = tableMergeLayout(table.cells, table.cellMerges, table.headerRows);
  if (layout.merges.length !== (table.cellMerges?.length ?? 0)) return;
  const selected = layout.merges.filter(merge => intersects(merge, range));
  if (!selected.length || selected.some(merge => !contained(merge, range))) return;
  return { ...table, cellMerges: layout.merges.filter(merge => !intersects(merge, range)) };
}

/** Equalize selected physical columns while keeping their combined share. */
export function distributeTableColumns(table: OmiTableBlockData, start: TableCellPosition, end: TableCellPosition): OmiTableBlockData | undefined {
  const range = bounds(table, start, end);
  if (!range || range.left === range.right) return;
  const widths = tableColumnWidths(table.cells, table.columnWidths);
  const total = widths.slice(range.left, range.right + 1).reduce((sum, width) => sum + width, 0);
  const each = total / (range.right - range.left + 1);
  if (!Number.isFinite(each) || each <= 0) return;
  const columnWidths = widths.map((width, column) => column >= range.left && column <= range.right ? each : width);
  return { ...table, columnWidths };
}

/** Apply one pagination policy to all selected physical rows. */
export function setTableRangeRowSplit(table: OmiTableBlockData, start: TableCellPosition, end: TableCellPosition, policy: OmiTableRowSplitPolicy | 'inherit'): OmiTableBlockData | undefined {
  const range = bounds(table, start, end);
  if (!range || !['keep', 'allow', 'inherit'].includes(policy)) return;
  const rowSplitOverrides = pruneTableRowSplitOverrides(table.cells, table.rowSplitOverrides);
  for (let row = range.top; row <= range.bottom; row++) {
    if (policy === 'inherit') delete rowSplitOverrides[String(row)];
    else rowSplitOverrides[String(row)] = policy;
  }
  return { ...table, rowSplitOverrides };
}
