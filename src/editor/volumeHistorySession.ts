import { undoDepth, redoDepth, undo, redo } from '@tiptap/pm/history';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { createVolumeHistoryJournal } from './volumeHistoryJournal';
import { observeNativeHistory } from './nativeHistoryObserver';

export interface VolumeHistoryOwner {
  readState(): EditorState;
  dispatch(transaction: Transaction): void;
  usable(): boolean;
}

/** One instance per document session. Native history remains authoritative.
 * Only explicitly observed, unambiguous events are eligible for routing. */
export function createVolumeHistorySession() {
  const journal = createVolumeHistoryJournal<VolumeHistoryOwner>();
  const owners = new Set<VolumeHistoryOwner>();
  let valid = true;
  let executing = false;
  function invalidate() { valid = false; journal.reset(); }
  return {
    register(owner: VolumeHistoryOwner) {
      if (!valid || owners.has(owner)) return false;
      const state = owner.readState();
      if (undoDepth(state) || redoDepth(state)) { invalidate(); return false; }
      if (!journal.register(owner, 0)) { invalidate(); return false; }
      owners.add(owner); return true;
    },
    unregister(owner: VolumeHistoryOwner) {
      if (owners.delete(owner)) invalidate();
    },
    observe(owner: VolumeHistoryOwner, before: EditorState, after: EditorState, transactions: readonly Transaction[]) {
      if (!valid || !owners.has(owner)) return;
      if (executing) return;
      const kind = observeNativeHistory(before, after, transactions);
      if (kind === 'none') return;
      // Local shortcuts, grouped changes, pruning and external updates may
      // break cross-owner ordering; never infer a global command from them.
      if (kind !== 'event' || !journal.record(owner, undoDepth(after), true)) invalidate();
    },
    execute(kind: 'undo' | 'redo'): boolean {
      if (!valid || executing) return false;
      const owner = journal.peek(kind, candidate => owners.has(candidate) && candidate.usable()
        ? undoDepth(candidate.readState()) : null);
      if (!owner) return false;
      const before = owner.readState();
      let dispatched = false;
      executing = true;
      try {
        const changed = (kind === 'undo' ? undo : redo)(before, transaction => {
          dispatched = true;
          owner.dispatch(transaction);
        });
        if (!changed || !dispatched || !owner.usable()) { invalidate(); return false; }
        const after = owner.readState();
        if (redoDepth(after) !== redoDepth(before) + (kind === 'undo' ? 1 : -1)
          || !journal.commit(kind, owner, undoDepth(after))) { invalidate(); return false; }
        return true;
      } catch {
        invalidate();
        return false;
      } finally { executing = false; }
    },
    get valid() { return valid; },
  };
}
