import type * as Y from 'yjs';
import type { createCollaborativePublicationSession } from './collaborativePublicationSession';

type Session = Pick<NonNullable<ReturnType<typeof createCollaborativePublicationSession>>, 'status' | 'canUndo' | 'canRedo' | 'dispose'>;
export type PublicationFeedbackState = 'connecting' | 'synchronizing' | 'unauthorized' | 'expired'
  | 'revision-required' | 'layout-blocked' | 'editable' | 'closed';

export interface PublicationConnectionEvidence {
  readonly connected: boolean;
  readonly synchronized: boolean;
  readonly mayEdit: boolean;
  readonly expiresAt: number;
}
export interface PublicationFeedbackSnapshot {
  readonly state: PublicationFeedbackState;
  readonly canEdit: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

const blocked = (state: Exclude<PublicationFeedbackState, 'editable'>): PublicationFeedbackSnapshot =>
  Object.freeze({ state, canEdit: false, canUndo: false, canRedo: false });

/** Feedback is not authorization. The owner must report connection changes
 * synchronously and dispose the command session on replacement or disconnect.
 * Never infer server acknowledgement or durable persistence from a Yjs event. */
export function createPublicationFeedback(
  document: Y.Doc,
  session: Session,
  readConnection: () => PublicationConnectionEvidence,
  subscribeConnection: (notify: () => void) => () => void,
  now: () => number = Date.now,
) {
  let disposed = false;
  let invalidated = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const compute = (): PublicationFeedbackSnapshot => {
    if (disposed) return blocked('closed');
    const connection = readConnection();
    const clock = now();
    const stop = (state: Exclude<PublicationFeedbackState, 'editable'>) => {
      if (!invalidated) {
        invalidated = true;
        session.dispose();
      }
      return blocked(state);
    };
    if (!connection.connected) return stop('connecting');
    if (!connection.synchronized) return stop('synchronizing');
    if (!connection.mayEdit) return stop('unauthorized');
    if (!Number.isFinite(clock) || !Number.isFinite(connection.expiresAt) || connection.expiresAt <= clock)
      return stop('expired');
    if (invalidated) return blocked('revision-required');
    const status = session.status();
    if (status === 'closed') return blocked('closed');
    if (status === 'stale') return stop('revision-required');
    if (status === 'invalid-layout') return Object.freeze({ state: 'layout-blocked', canEdit: false, canUndo: session.canUndo(), canRedo: session.canRedo() });
    return Object.freeze({ state: 'editable', canEdit: true, canUndo: session.canUndo(), canRedo: session.canRedo() });
  };
  let snapshot = compute();
  // Cache identity for useSyncExternalStore; repeated equivalent events do
  // not trigger a render. Timer observes expiry even without document updates.
  const schedule = () => {
    clearTimeout(timer);
    if (disposed || invalidated || snapshot.state === 'closed') return;
    const remaining = readConnection().expiresAt - now();
    if (Number.isFinite(remaining)) timer = setTimeout(refresh, Math.max(1, Math.min(remaining, 2147483647)));
  };
  function refresh() {
    if (disposed) return;
    const next = compute();
    const changed = next.state !== snapshot.state || next.canEdit !== snapshot.canEdit
      || next.canUndo !== snapshot.canUndo || next.canRedo !== snapshot.canRedo;
    if (changed) snapshot = next;
    schedule();
    if (changed) for (const listener of [...listeners]) listener();
  }
  document.on('update', refresh);
  const unsubscribe = subscribeConnection(refresh);
  refresh();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void): () => void {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      document.off('update', refresh);
      unsubscribe();
      session.dispose();
      snapshot = blocked('closed');
      const pending = [...listeners];
      listeners.clear();
      for (const listener of pending) listener();
    },
  };
}
