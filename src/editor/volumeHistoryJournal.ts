/** Tracks the ordering of native history events without copying documents.
 * An owner must report native undo/redo depth changes, not raw keystrokes.
 * Invalidation is conservative: never redirect a command to another owner
 * when the expected owner or history event is no longer available.
 */
export function createVolumeHistoryJournal<Owner extends object>() {
  type Entry = { owner: Owner; depth: number };
  const undo: Entry[] = [], redo: Entry[] = [];
  const depths = new Map<Owner, number>();
  function reset() { undo.length = 0; redo.length = 0; depths.clear(); }
  return {
    register(owner: Owner, depth: number) {
      if (depths.has(owner) || !Number.isSafeInteger(depth) || depth < 0) return false;
      depths.set(owner, depth);
      return true;
    },
    unregister(owner: Owner) {
      if (!depths.has(owner)) return;
      // Losing an owner means chronology can no longer be proved.
      reset();
    },
    record(owner: Owner, depth: number, changed: boolean) {
      const previous = depths.get(owner);
      if (previous === undefined || !Number.isSafeInteger(depth) || depth < 0) return false;
      if (!changed && depth === previous) return true;
      if (!changed || depth !== previous + 1) {
        // Grouped edits and external reconciliation cannot be ordered reliably
        // without the native event boundary. Do not invent a history entry.
        reset();
        return false;
      }
      undo.push({ owner, depth }); redo.length = 0; depths.set(owner, depth);
      return true;
    },
    extendLatest(owner: Owner, depth: number): boolean {
      const latest = undo.at(-1);
      if (!latest || latest.owner !== owner || latest.depth !== depth || depths.get(owner) !== depth || redo.length) {
        reset(); return false;
      }
      return true;
    },
    peek(kind: 'undo' | 'redo', readDepth: (owner: Owner) => number | null): Owner | null {
      const entry = (kind === 'undo' ? undo : redo).at(-1);
      if (!entry || readDepth(entry.owner) !== entry.depth - (kind === 'redo' ? 1 : 0)) return null;
      return entry.owner;
    },
    commit(kind: 'undo' | 'redo', owner: Owner, depth: number): boolean {
      const from = kind === 'undo' ? undo : redo, to = kind === 'undo' ? redo : undo;
      const entry = from.at(-1);
      if (!entry || entry.owner !== owner || depth !== entry.depth - (kind === 'undo' ? 1 : 0)) {
        reset(); return false;
      }
      from.pop(); to.push(entry); depths.set(owner, depth); return true;
    },
    reset,
  };
}
