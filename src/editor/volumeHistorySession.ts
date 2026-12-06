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

export interface VolumeHistoryGroupMember {
  readonly owner: VolumeHistoryOwner;
  readonly before: EditorState;
  readonly transaction: Transaction;
}

/** Must publish the complete group atomically, including canonical state,
 * and report each root batch through the session observer. Sequential live
 * dispatch is not a valid implementation. */
export type VolumeHistoryGroupKind = 'event' | 'undo' | 'redo';

export type VolumeHistoryGroupCommit = (members: readonly VolumeHistoryGroupMember[],
  validate: () => boolean, kind: VolumeHistoryGroupKind) => VolumeHistoryCommandResult;

/** Validate staged native history before publishing, not only after observation. */
export function volumeGroupHistoryTransitionIsValid(kind: VolumeHistoryGroupKind, before: EditorState, after: EditorState): boolean {
  const delta = kind === 'undo' ? -1 : 1;
  return undoDepth(after) === undoDepth(before) + delta
    && (kind === 'event' ? redoDepth(after) === 0 : redoDepth(after) === redoDepth(before) - delta);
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
  let expectedGroup: Map<VolumeHistoryOwner, { member: VolumeHistoryGroupMember; observed: EditorState | null }> | null = null;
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
  function runGroup(kind: 'event' | 'undo' | 'redo', members: readonly VolumeHistoryGroupMember[],
    commit: VolumeHistoryGroupCommit): VolumeHistoryCommandResult {
    if (!valid || executing || members.length < 2 || new Set(members.map(m => m.owner)).size !== members.length) return 'blocked';
    executing = true;
    let attempted = false;
    try {
      const validate = () => valid && members.every(m => owners.has(m.owner) && m.owner.usable()
        && m.owner.readState() === m.before && m.transaction.before === m.before.doc
        && m.transaction.docChanged && undoDepth(m.before) < maxTrackedNativeDepth - 1);
      if (!validate()) return 'blocked';
      expectedGroup = new Map(members.map(member => [member.owner, { member, observed: null }]));
      attempted = true;
      const result = commit(members, validate, kind);
      if (result === 'blocked' && valid && [...expectedGroup.values()].every(item => !item.observed) && validate()) return 'blocked';
      if (result !== 'applied' || !valid) {
        invalidate('group-dispatch-not-confirmed'); return 'uncertain';
      }
      const confirmations = [];
      for (const member of members) {
        const after = member.owner.readState();
        const observation = expectedGroup.get(member.owner);
        if (!owners.has(member.owner) || !member.owner.usable() || observation?.observed !== after
          || !volumeGroupHistoryTransitionIsValid(kind, member.before, after)) {
          invalidate('group-native-depth-or-state-mismatch'); return 'uncertain';
        }
        confirmations.push({ owner: member.owner, depth: undoDepth(after) });
      }
      if (!(kind === 'event' ? journal.recordGroup(confirmations) : journal.commitGroup(kind, confirmations))) {
        invalidate('group-journal-mismatch'); return 'uncertain';
      }
      hasEvents = true;
      return 'applied';
    } catch {
      if (attempted) { invalidate('group-command-exception'); return 'uncertain'; }
      return 'blocked';
    } finally { expectedGroup = null; executing = false; }
  }
  return {
    /** Explicit group adapter only; ordinary keyboard routing remains unchanged. */
    executeGroupEdit(members: readonly VolumeHistoryGroupMember[], commit: VolumeHistoryGroupCommit) {
      return runGroup('event', members, commit);
    },
    executeGroupHistory(kind: 'undo' | 'redo', commit: VolumeHistoryGroupCommit): VolumeHistoryCommandResult {
      if (!valid || executing) return 'blocked';
      try {
        const group = journal.peekGroup(kind, owner => owners.has(owner) && owner.usable() ? undoDepth(owner.readState()) : null);
        if (!group || group.length < 2) return 'blocked';
        const members: VolumeHistoryGroupMember[] = [];
        for (const { owner } of group) {
          const before = owner.readState();
          let transaction: Transaction | undefined;
          if (!(kind === 'undo' ? undo : redo)(before, tr => { transaction = tr; }) || !transaction) return 'blocked';
          members.push({ owner, before, transaction });
        }
        return runGroup(kind, members, commit);
      } catch { invalidate('group-target-read-failed'); return 'blocked'; }
    },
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
        if (expectedGroup) {
          const item = expectedGroup.get(owner);
          if (!item || item.observed || item.member.before !== before || !isRootHistoryBatch(transactions)
            || transactions[0] !== item.member.transaction
            || transactions.slice(1).some(tr => tr.docChanged)) {
            invalidate('unexpected-group-native-batch'); return;
          }
          item.observed = after;
          return;
        }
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
