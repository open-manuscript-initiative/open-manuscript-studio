import type { WorkspaceDocumentIdentity } from '../workspace/documentSession';
import type { VolumeAtomicPort, VolumeAtomicRequest } from './volumeAtomicFormatting';
import type { VolumeFormattingOwner } from './volumeSelectionFormatting';

type Snapshot = readonly VolumeFormattingOwner[];
type Entry = { readonly before: Snapshot; readonly after: Snapshot };

/** Detached reference adapter. Only immutable snapshots owned exclusively by
 * this adapter may be used. Do not pass live view states or plugin callbacks
 * with external side effects. Persistence and live editor reconciliation are
 * intentionally outside this prototype. */
export function createDetachedVolumeAtomicStore(identity: WorkspaceDocumentIdentity, initial: Snapshot) {
  const scope = Object.freeze({ ...identity });
  let current: Snapshot = Object.freeze(initial.map(owner => Object.freeze({ ...owner })));
  let undo: readonly Entry[] = [], redo: readonly Entry[] = [];
  let busy = false;
  const port: VolumeAtomicPort = {
    readIdentity: () => scope,
    readOwners: () => current,
    commit(request: VolumeAtomicRequest) {
      if (busy || request.identity.tabId !== scope.tabId || request.identity.manuscriptId !== scope.manuscriptId
        || !request.members.length || new Set(request.members.map(member => member.rootSectionId)).size !== request.members.length) return 'blocked';
      busy = true;
      try {
        if (!request.validate()) return 'blocked';
        const before = current;
        const staged = [...before];
        for (const member of request.members) {
          const index = before.findIndex(owner => owner.rootSectionId === member.rootSectionId);
          const owner = before[index];
          if (!owner || !owner.editable || owner.identity !== member.identity || owner.state !== member.before
            || owner.doc !== owner.state.doc || member.transaction.before !== owner.doc || !member.transaction.docChanged) return 'blocked';
          const applied = owner.state.applyTransaction(member.transaction);
          if (applied.transactions.length !== 1 || applied.transactions[0] !== member.transaction
            || !applied.state.doc.eq(member.transaction.doc)) return 'blocked';
          staged[index] = Object.freeze({ ...owner, state: applied.state, doc: applied.state.doc });
        }
        if (current !== before || !request.validate()) return 'blocked';
        const after = Object.freeze(staged);
        const nextUndo = [...undo, { before, after }];
        // No callbacks, persistence or view dispatch in the publication boundary.
        current = after; undo = nextUndo; redo = [];
        return 'applied';
      } catch { return 'blocked'; }
      finally { busy = false; }
    },
  };
  return {
    port,
    undo(): boolean {
      const entry = undo.at(-1);
      if (busy || !entry || current !== entry.after) return false;
      const nextUndo = undo.slice(0, -1), nextRedo = [...redo, entry];
      current = entry.before; undo = nextUndo; redo = nextRedo;
      return true;
    },
    redo(): boolean {
      const entry = redo.at(-1);
      if (busy || !entry || current !== entry.before) return false;
      const nextRedo = redo.slice(0, -1), nextUndo = [...undo, entry];
      current = entry.after; undo = nextUndo; redo = nextRedo;
      return true;
    },
    get undoDepth() { return undo.length; },
    get redoDepth() { return redo.length; },
  };
}
