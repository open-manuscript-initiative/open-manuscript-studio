import { Plugin, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { VolumeHistoryOwner, createVolumeHistorySession } from './volumeHistorySession';

type Session = ReturnType<typeof createVolumeHistorySession>;

/** Observe applied states through a plugin view, not Tiptap's root-only
 * transaction event. Keep batches local to the plugin state and never dispatch
 * from the observer. Uncertain or skipped updates invalidate routing. */
export function createVolumeHistoryObservationPlugin(session: Session, owner: VolumeHistoryOwner) {
  type Batch = { token: object; previousToken: object | null; transactions: readonly Transaction[] };
  let retained: EditorState | null = null;
  let generation = 0;
  let registered = false;
  const sameHistory = (a: EditorState, b: EditorState) => {
    const history = a.plugins.find(candidate => candidate.spec.key?.key === 'history Plugin<Batch | null> = new Plugin<Batch | null>({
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
      let previous = view.state;
      const lifetime = ++generation;
      if (registered && retained && !sameHistory(retained, previous)) {
        session.unregister(owner, 'view-recreated-with-changed-history'); registered = false;
      }
      if (!registered) registered = session.register(owner, view.state);
      retained = previous;
      return {
        update(nextView, oldState) {
          const next = nextView.state;
          if (!registered || lifetime !== generation || next === previous) return;
          if (sameHistory(previous, next) && plugin.getState(previous) === plugin.getState(next)) {
            previous = next; retained = next; return;
          }
          const batch = plugin.getState(next);
          if (oldState !== previous || !batch || batch.previousToken !== (plugin.getState(previous)?.token ?? null)) {
            session.unregister(owner, 'observation-gap');
          } else {
            session.observe(owner, previous, next, batch.transactions);
          }
          previous = next; retained = next;
        },
        destroy() {
          // ProseMirror recreates plugin views when its plugin set changes.
          // Preserve registration only across synchronous, identical-history remounts.
          queueMicrotask(() => {
            if (lifetime !== generation) return;
            if (registered) session.unregister(owner, 'view-destroyed');
            registered = false; retained = null;
          });
        },
      };
    },
  });
  return plugin;
}
);
    return Boolean(history && b.plugins.includes(history) && history.getState(a) === history.getState(b) && a.doc.eq(b.doc));
  };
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
      let previous = view.state;
      const registered = session.register(owner, view.state);
      return {
        update(nextView, oldState) {
          const next = nextView.state;
          if (!registered || next === previous) return;
          const batch = plugin.getState(next);
          if (oldState !== previous || !batch || batch.previousToken !== (plugin.getState(previous)?.token ?? null)) {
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
