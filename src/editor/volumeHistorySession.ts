import { undoDepth, redoDepth, undo, redo } from '@tiptap/pm/history';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { createVolumeHistoryJournal } from './volumeHistoryJournal';
import { isRootHistoryBatch, observeNativeHistory } from './nativeHistoryObserver';

export type VolumeHistoryCommandResult = 'applied' | 'blocked' | 'uncertain';

export interface VolumeHistoryOwner {
  readonly identity?: object;
  readState(): EditorState;
  dispatch(transaction: Transaction): void;
  usable(): boolean;
}

/** One instance per document session. Native history remains authoritative.
 * Only explicitly observed, unambiguous events are eligible for routing. */
export function createVolumeHistorySession() {
  const journal = createVolumeHistoryJournal<VolumeHistoryOwner>();
  const owners = new Set<VolumeHistoryOwner>();
  // Stay below the default native history limit (100). This is a conservative
  // prototype limit, not a proof for arbitrary history configurations.
  const maxTrackedNativeDepth = 50;
  let valid = true;
  let invalidationReason: string | null = null;
  let hasEvents = false;
  let executing = false;
  let expected: { owner: VolumeHistoryOwner; before: EditorState; transaction: Transaction; observed: EditorState | null } | null = null;
  function invalidate(reason: string) {
    if (valid) invalidationReason = reason;
    valid = false; journal.reset(); owners.clear();
  }
  function target(kind: 'undo' | 'redo'): VolumeHistoryOwner | null {
    if (!valid || executing) return null;
    try {
      return journal.peek(kind, candidate => owners.has(candidate) && candidate.usable()
        ? undoDepth(candidate.readState()) : null);
    } catch { invalidate('target-read-failed'); return null; }
  }
  function executeDetailed(kind: 'undo' | 'redo'): VolumeHistoryCommandResult {
    const owner = target(kind);
    if (!owner) return 'blocked';
    let dispatched = false;
    executing = true;
    try {
      const before = owner.readState();
      const changed = (kind === 'undo' ? undo : redo)(before, transaction => {
        dispatched = true;
        expected = { owner, before, transaction, observed: null };
        owner.dispatch(transaction);
      });
      if (!changed || !dispatched || !valid || !owners.has(owner) || !owner.usable()) {
        invalidate('native-dispatch-not-confirmed'); return dispatched ? 'uncertain' : 'blocked';
      }
      const after = owner.readState();
      const confirmation = expected as { observed: EditorState | null } | null;
      if (confirmation?.observed !== after || redoDepth(after) !== redoDepth(before) + (kind === 'undo' ? 1 : -1)
        || !journal.commit(kind, owner, undoDepth(after))) {
        invalidate('native-depth-or-state-mismatch'); return 'uncertain';
      }
      return 'applied';
    } catch {
      invalidate('native-command-exception');
      return dispatched ? 'uncertain' : 'blocked';
    } finally { expected = null; executing = false; }
  }
  return {
    covers(identities: readonly object[]): boolean {
      if (!valid || identities.length < 2 || identities.length !== owners.size || new Set(identities).size !== identities.length) return false;
      const registered = new Set([...owners].map(owner => owner.identity));
      return identities.every(identity => registered.has(identity));
    },
    canExecute(kind: 'undo' | 'redo'): boolean { return target(kind) !== null; },
    executeDetailed,
    register(owner: VolumeHistoryOwner, mountedState?: EditorState) {
      if (!valid || owners.has(owner)) return false;
      const state = mountedState ?? owner.readState();
      if (undoDepth(state) || redoDepth(state)) { invalidate('registered-with-existing-history'); return false; }
      if (!journal.register(owner, 0)) { invalidate('duplicate-journal-owner'); return false; }
      owners.add(owner); return true;
    },
    unregister(owner: VolumeHistoryOwner, reason = 'owner-removed') {
      if (!owners.delete(owner)) return;
      if (hasEvents || executing) { invalidate(reason); return; }
      // Before the first native event there is no chronology to lose.
      journal.reset();
      for (const remaining of owners) {
        if (undoDepth(remaining.readState()) || redoDepth(remaining.readState()) || !journal.register(remaining, 0)) {
          invalidate(reason); return;
        }
      }
    },
    observe(owner: VolumeHistoryOwner, before: EditorState, after: EditorState, transactions: readonly Transaction[]) {
      if (!valid || !owners.has(owner)) return;
      if (executing) {
        if (!expected || expected.owner !== owner || expected.before !== before || expected.observed
          || !isRootHistoryBatch(transactions) || transactions[0] !== expected.transaction
          || transactions.slice(1).some(tr => tr.docChanged && tr.getMeta('addToHistory') === false)) { invalidate('unexpected-native-dispatch-batch'); return; }
        expected.observed = after;
        return;
      }
      const kind = observeNativeHistory(before, after, transactions);
      if (kind === 'none') return;
      if (!hasEvents && !undoDepth(before) && !redoDepth(before) && !undoDepth(after) && !redoDepth(after)
        && isRootHistoryBatch(transactions) && transactions[0]?.getMeta('addToHistory') === false) return;
      const depth = undoDepth(after);
      if (depth >= maxTrackedNativeDepth) { invalidate('native-depth-limit'); return; }
      if (kind === 'group-candidate') {
        // A group spanning another owner's edit cannot be globally ordered.
        if (!journal.extendLatest(owner, depth)) invalidate('cross-owner-native-group');
        return;
      }
      if (kind !== 'event' || !journal.record(owner, depth, true)) {
        invalidate('native-observation:' + kind); return;
      }
      hasEvents = true;
    },
    execute(kind: 'undo' | 'redo'): boolean {
      return executeDetailed(kind) === 'applied';
    },
    get valid() { return valid; },
    get invalidationReason() { return invalidationReason; },
  };
}
