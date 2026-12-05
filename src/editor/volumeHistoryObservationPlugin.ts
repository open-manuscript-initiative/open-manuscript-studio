import type { EditorState, Transaction } from '@tiptap/pm/state';
import { Plugin } from '@tiptap/pm/state';
import type { VolumeHistoryOwner } from './volumeHistorySession';
import { createVolumeHistorySession } from './volumeHistorySession';

type Session = ReturnType<typeof createVolumeHistorySession>;

/** Observe applied states through a plugin view, not Tiptap's root-only
 * transaction event. Keep batches local to the plugin state and never dispatch
 * from the observer. Uncertain or skipped updates invalidate routing. */
export function createVolumeHistoryObservationPlugin(session: Session, owner: VolumeHistoryOwner) {
  type Batch = { before: EditorState; transactions: readonly Transaction[] };
  const plugin: Plugin<Batch | null> = new Plugin<Batch | null>({
    state: {
      init: () => null,
      apply(transaction, batch, before) {
        const root = transaction.getMeta('appendedTransaction') as Transaction | undefined;
        if (root && batch?.transactions[0] === root) {
          return { before: batch.before, transactions: [...batch.transactions, transaction] };
        }
        return { before, transactions: [transaction] };
      },
    },
    view(view) {
      let previous = view.state;
      const registered = session.register(owner);
      return {
        update(nextView, oldState) {
          const next = nextView.state;
          if (!registered || next === previous) return;
          const batch = plugin.getState(next);
          if (oldState !== previous || !batch || batch.before !== previous) {
            session.unregister(owner);
          } else {
            session.observe(owner, previous, next, batch.transactions);
          }
          previous = next;
        },
        destroy() { if (registered) session.unregister(owner); },
      };
    },
  });
  return plugin;
}
