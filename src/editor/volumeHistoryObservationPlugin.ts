import { history } from '@tiptap/pm/history';
import { Plugin, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { VolumeHistoryOwner, createVolumeHistorySession } from './volumeHistorySession';

type Session = ReturnType<typeof createVolumeHistorySession>;

// A read-only accessor for the shared native history plugin key. No extra
// history plugin is installed. Comparing its state object detects a reset
// even when the visible undo/redo depths happen to remain the same.
const nativeHistory = history();

/** Observe applied batches while distinguishing a plugin-view rebuild from
 * actual editor loss. ProseMirror recreates plugin views on reconfiguration. */
export function createVolumeHistoryObservationPlugin(session: Session, owner: VolumeHistoryOwner) {
  type Batch = { token: object; previousToken: object | null; transactions: readonly Transaction[] };
  let previous: EditorState | null = null;
  let registered = false;
  let attached = false;
  let generation = 0;
  const trackedOwner: VolumeHistoryOwner = {
    identity: owner.identity, readState: () => owner.readState(),
    dispatch: tr => owner.dispatch(tr), usable: () => attached && owner.usable(),
  };
  function release(reason: string) {
    if (registered) session.unregister(trackedOwner, reason);
    registered = false;
    previous = null;
  }
  function sameHistory(a: EditorState, b: EditorState): boolean {
    const native = nativeHistory.getState(a);
    return native !== undefined && native === nativeHistory.getState(b) && a.doc.eq(b.doc)
      && plugin.getState(a) === plugin.getState(b);
  }
  const plugin: Plugin<Batch | null> = new Plugin<Batch | null>({
    state: {
      init: () => null,
      apply(transaction, batch) {
        const root = transaction.getMeta('appendedTransaction') as Transaction | undefined;
        if (root && batch?.transactions[0] === root) {
          return { token: {}, previousToken: batch.previousToken, transactions: [...batch.transactions, transaction] };
        }
        return { token: {}, previousToken: batch?.token ?? null, transactions: [transaction] };
      },
    },
    view(view) {
      const currentGeneration = ++generation;
      attached = true;
      if (registered && previous) {
        if (!sameHistory(previous, view.state)) release('plugin-view-history-changed');
      }
      if (!registered) registered = session.register(trackedOwner, view.state);
      previous = view.state;
      return {
        update(nextView, oldState) {
          const next = nextView.state;
          if (!registered || !previous || generation !== currentGeneration || next === previous) return;
          // State.reconfigure retains the exact history and observer state.
          // It is not a transaction and must not break chronology.
          if (sameHistory(previous, next)) { previous = next; return; }
          const batch = plugin.getState(next);
          if ((oldState !== previous && !sameHistory(previous, oldState))
            || !batch || batch.previousToken !== (plugin.getState(previous)?.token ?? null)) {
            release('observer-batch-gap');
          } else {
            session.observe(trackedOwner, previous, next, batch.transactions);
            previous = next;
          }
        },
        destroy() {
          if (generation !== currentGeneration) return;
          attached = false;
          // ProseMirror destroys and recreates plugin views synchronously
          // when its plugin set changes. Actual removal survives the microtask.
          queueMicrotask(() => {
            if (generation === currentGeneration && !attached) release('editor-view-removed');
          });
        },
      };
    },
  });
  return plugin;
}
