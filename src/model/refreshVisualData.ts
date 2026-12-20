import { readPlot, validPlotCells } from './functionPlot';
import type { OmiChartBlockData, OmiTableBlockData } from '../types/omi';
import {
  parseTableCellContent, prunePublicationCellOverrides, prunePublicationCellStyles, pruneTableCellFormats,
  pruneTableRowHeights, pruneTableRowSplitOverrides, tableCellDocument, tableCellPlainText, tableColumnWidths,
  tableHeaderRows, tableMergeLayout,
} from './tableLayout';
import { MAX_TABLE_CELLS } from './visualBlocks';

export type DataVisual = OmiChartBlockData | OmiTableBlockData;

// Changed values can inherit uniform character and paragraph formatting. Never
// silently discard a note, citation, nested table, link or mixed text runs.
function refreshRichCells(table: OmiTableBlockData, cells: string[][]) {
  const content: Record<string, string> = {};
  for (const [key, source] of Object.entries(table.cellContent ?? {})) {
    const [row, column] = key.split(':').map(Number);
    const value = cells[row!]?.[column!];
    if (value !== undefined && value === table.cells[row!]?.[column!]) {
      content[key] = source;
      continue;
    }
    const doc = tableCellDocument(table, row!, column!);
    const paragraph = doc?.content?.[0];
    const run = paragraph?.content?.[0];
    if (!doc || doc.content?.length !== 1 || paragraph?.type !== 'paragraph' ||
        (paragraph.content?.length ?? 0) > 1 || (run && run.type !== 'text') ||
        run?.marks?.some(mark => mark.type === 'omiLink')) return;
    if (value === undefined) continue;
    paragraph.content = value ? [{ ...run, type: 'text', text: value }] : [];
    const serialized = JSON.stringify(doc);
    const valid = parseTableCellContent(serialized);
    if (!valid || tableCellPlainText(valid) !== value) return;
    content[key] = serialized;
  }
  return content;
}

// The existing manuscript owns presentation, identifiers and captions. The
// runner supplies only the data matrix and plot coordinates, never editor metadata.
export function refreshVisualData(previous: DataVisual, incoming: DataVisual): DataVisual | undefined {
  const { cells } = incoming;
  const width = cells[0]?.length;
  if (!width || cells.length * width > MAX_TABLE_CELLS ||
      !cells.every(row => row.length === width && row.every(cell => typeof cell === 'string'))) return;
  if (previous.kind === 'chart') {
    if (incoming.kind !== 'chart' || previous.chartType !== incoming.chartType) return;
    if (previous.functionPlot || incoming.functionPlot) {
      const functionPlot = readPlot(incoming.functionPlot);
      if (!previous.functionPlot || !functionPlot || !validPlotCells(functionPlot, cells)) return;
      return { ...previous, functionPlot, cells };
    }
    return { ...previous, cells };
  }
  if (incoming.kind !== 'table') return;
  const next = { ...previous, cells };
  if (previous.headerRows !== undefined) next.headerRows = tableHeaderRows(cells, previous.headerRows);
  if (previous.cellMerges) {
    // Refuse the replacement if a merge would hide new values or be clipped.
    if (tableMergeLayout(cells, previous.cellMerges, next.headerRows).merges.length !== previous.cellMerges.length) return;
  }
  if (previous.cellContent) {
    const content = refreshRichCells(previous, cells);
    if (!content) return;
    next.cellContent = content;
  }
  if (previous.columnWidths && width !== previous.columnWidths.length) {
    const widths = tableColumnWidths(previous.cells, previous.columnWidths);
    next.columnWidths = tableColumnWidths(cells, cells[0]!.map((_, i) => widths[i] ?? 100 / widths.length));
  }
  if (previous.cellFormats) next.cellFormats = pruneTableCellFormats(cells, previous.cellFormats);
  if (previous.rowSplitOverrides) next.rowSplitOverrides = pruneTableRowSplitOverrides(cells, previous.rowSplitOverrides);
  if (previous.rowHeights) next.rowHeights = pruneTableRowHeights(cells, previous.rowHeights);
  if (previous.publicationCellStyles) next.publicationCellStyles = prunePublicationCellStyles(cells, previous.publicationCellStyles);
  if (previous.publicationCellOverrides) next.publicationCellOverrides = prunePublicationCellOverrides(cells, previous.publicationCellOverrides);
  return next;
}
