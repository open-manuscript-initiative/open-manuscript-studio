import { PUBLICATION_OVERLAY_ROOTS } from './collaborativePublicationSchema';
import type { OmiTableBlockData } from '../types/omi';
import type { CollaborativePublicationBinding } from './collaborativePublicationContract';

const rootName = PUBLICATION_OVERLAY_ROOTS.tables;
export interface CollaborativeTableBaseline {
  readonly blockId: string;
  readonly table: OmiTableBlockData;
}

function validTable(table: OmiTableBlockData): boolean {
  const width = table.cells[0]?.length ?? 0;
  if (!width || !table.cells.length || table.cells.some(row => row.length !== width
    || row.some(cell => typeof cell !== 'string'))) return false;
  const occupied = new Set<string>();
  for (const merge of table.cellMerges ?? []) {
    const { row, column, rowSpan, colSpan } = merge;
    if (![row, column, rowSpan, colSpan].every(Number.isSafeInteger)
      || row < 0 || column < 0 || rowSpan < 1 || colSpan < 1
      || row + rowSpan > table.cells.length || column + colSpan > width) return false;
    for (let r = row; r < row + rowSpan; r++) {
      for (let c = column; c < column + colSpan; c++) {
        const key = r + ':' + c;
        if (occupied.has(key)) return false;
        occupied.add(key);
        if ((r !== row || c !== column) && table.cells[r]![c] !== '') return false;
      }
    }
  }
  return true;
}

function editable(table: OmiTableBlockData, row: number, column: number): boolean {
  if (!Number.isSafeInteger(row) || !Number.isSafeInteger(column)
    || row < 0 || column < 0 || row >= table.cells.length
    || column >= (table.cells[row]?.length ?? 0)) return false;
  // Never silently discard a rich cell document or write into a covered cell.
  if (Object.hasOwn(table.cellContent ?? {}, row + ':' + column)) return false;
  return !(table.cellMerges ?? []).some(merge =>
    row >= merge.row && row < merge.row + merge.rowSpan
    && column >= merge.column && column < merge.column + merge.colSpan
    && (row !== merge.row || column !== merge.column));
}

/** Detached experimental cell replacement overlay. All peers must share the
 * same accepted baseline revision and immutable row/column topology.
 * Different cells merge independently; same-cell replacements use Y.Map
 * conflict resolution, not character-level collaborative rich text. */
export function createCollaborativeTableOverlay(
  binding: CollaborativePublicationBinding,
  isCurrent: (binding: CollaborativePublicationBinding) => boolean,
  tables: readonly CollaborativeTableBaseline[],
) {
  const baseline = structuredClone(tables);
  const byId = new Map(baseline.map(item => [item.blockId, item.table]));
  const valid = byId.size === baseline.length && baseline.every(item =>
    item.blockId.trim().length > 0 && validTable(item.table));
  const usable = () => valid && isCurrent(binding);
  return {
    set(blockId: string, row: number, column: number, text: string): boolean {
      const table = byId.get(blockId);
      if (!usable() || !table || !editable(table, row, column)
        || typeof text !== 'string' || text.length > 65536) return false;
      binding.document.transact(() => {
        binding.document.getMap<string>(rootName).set(JSON.stringify([blockId, row, column]), text);
      }, 'omi-publication-table-overlay');
      return true;
    },
    project(): CollaborativeTableBaseline[] | null {
      if (!usable()) return null;
      const next = structuredClone([...baseline]);
      if (!binding.document.share.has(rootName)) return next;
      try {
        const map = binding.document.getMap<unknown>(rootName);
        const projected = new Map(next.map(item => [item.blockId, item.table]));
        for (const [encoded, value] of map) {
          const key: unknown = JSON.parse(encoded);
          if (!Array.isArray(key) || key.length !== 3 || typeof key[0] !== 'string'
            || typeof key[1] !== 'number' || typeof key[2] !== 'number'
            || typeof value !== 'string' || value.length > 65536) return null;
          const table = projected.get(key[0]);
          if (!table || !editable(table, key[1], key[2])) return null;
          // Reject noncanonical aliases of the same coordinate.
          if (encoded !== JSON.stringify(key)) return null;
          table.cells[key[1]]![key[2]] = value;
        }
        return next;
      } catch {
        return null;
      }
    },
  };
}
