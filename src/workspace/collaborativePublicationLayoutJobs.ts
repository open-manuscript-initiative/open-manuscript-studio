import type * as Y from 'yjs';
import type { CollaborativeLayoutInputs, createCollaborativeLayoutCoordinator } from './collaborativePublicationLayout';

type Snapshot = NonNullable<ReturnType<ReturnType<typeof createCollaborativeLayoutCoordinator>['prepare']>>;
export type PublicationLayoutJobResult<T> =
  | { kind: 'ready'; read: () => T | null }
  | { kind: 'blocked' | 'stale' | 'failed' | 'closed' };

/** Latest-request-wins scheduling for a future asynchronous pagination worker.
 * The renderer must consume detached inputs, never mutate the live document,
 * and honor the abort signal where possible. Results remain revision-bound. */
export function createPublicationLayoutJobs<T>(
  document: Y.Doc,
  prepare: () => Snapshot | null,
  render: (inputs: CollaborativeLayoutInputs, signal: AbortSignal) => Promise<T>,
) {
  let generation = 0;
  let closed = false;
  let active: AbortController | null = null;
  const invalidate = () => {
    generation++;
    const previous = active;
    active = null;
    previous?.abort();
  };
  document.on('update', invalidate);
  return {
    invalidate,
    async run(): Promise<PublicationLayoutJobResult<T>> {
      if (closed) return { kind: 'closed' };
      invalidate();
      const request = generation;
      const snapshot = prepare();
      const inputs = snapshot?.readInputs();
      if (!snapshot || !inputs) return { kind: 'blocked' };
      const controller = new AbortController();
      active = controller;
      const current = () => !closed && request === generation && !controller.signal.aborted && snapshot.isCurrent();
      try {
        if (!current()) return { kind: 'stale' };
        const rendered = await render(inputs, controller.signal);
        if (!current()) return { kind: 'stale' };
        const result = structuredClone(rendered);
        return { kind: 'ready', read: () => current() ? structuredClone(result) : null };
      } catch {
        return { kind: current() ? 'failed' : 'stale' };
      } finally {
        if (active === controller) active = null;
      }
    },
    dispose(): void {
      if (closed) return;
      closed = true;
      document.off('update', invalidate);
      invalidate();
    },
  };
}
