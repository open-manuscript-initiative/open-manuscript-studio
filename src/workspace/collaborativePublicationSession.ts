import { createPublicationLayoutJobs } from './collaborativePublicationLayoutJobs';
import type { CollaborativeLayoutInputs } from './collaborativePublicationLayout';
import { createPublicationConflictReview } from './collaborativePublicationConflict';
import type { CollaborativePublicationBinding } from './collaborativePublicationContract';
import { createPublicationRevisionGuard, type PublicationLoadedBaseline, type PublicationRevisionAuthority } from './collaborativePublicationRevision';
import { createCollaborativeLayoutCoordinator, type CollaborativeLayoutBaseline } from './collaborativePublicationLayout';
import { createCollaborativeStyleOverlay } from './collaborativePublicationStyles';
import { createCollaborativeTableOverlay } from './collaborativePublicationTables';
import { createCollaborativePageOverlay } from './collaborativePublicationPages';
import { createCollaborativeFrameOverlay } from './collaborativePublicationFrames';
import { createCollaborativePublicationUndo } from './collaborativePublicationUndo';

export interface PublicationSessionOptions {
  readonly binding: CollaborativePublicationBinding;
  readonly isCurrent: (binding: CollaborativePublicationBinding) => boolean;
  readonly readAuthority: () => PublicationRevisionAuthority | null;
  readonly readBaseline: () => PublicationLoadedBaseline;
  readonly layoutBaseline: CollaborativeLayoutBaseline;
  readonly readEnvironment: () => { revisionId: string; renderingEnvironment: string } | null;
  readonly now?: () => number;
}

/** Detached controller for a future mounted DTP owner. The caller must supply
 * layoutBaseline decoded from the verified baseline bytes and dispose on every
 * owner change/disconnect. No production transport or local-editor fallback. */
export function createCollaborativePublicationSession(options: PublicationSessionOptions) {
  const { binding, isCurrent, readAuthority, readBaseline, readEnvironment } = options;
  const baseline = structuredClone(options.layoutBaseline);
  if (baseline.revisionId !== readBaseline().revisionId) return null;
  const guard = createPublicationRevisionGuard(binding, isCurrent, readAuthority, readBaseline, options.now);
  if (!guard) return null;
  let disposed = false;
  const current = (candidate: CollaborativePublicationBinding) => !disposed && guard.isCurrent(candidate);
  const styles = createCollaborativeStyleOverlay(binding, current, baseline.paragraphStyles);
  const tables = createCollaborativeTableOverlay(binding, current, baseline.tables);
  const pages = createCollaborativePageOverlay(binding, current, baseline.pageStyles);
  const frames = createCollaborativeFrameOverlay(binding, current, baseline.frames);
  const layout = createCollaborativeLayoutCoordinator(binding, current, baseline, readEnvironment);
  const history = createCollaborativePublicationUndo(binding, current);
  if (!history) { guard.invalidate(); return null; }
  const jobDisposers = new Set<() => void>();
  const ready = () => current(binding) && layout.prepare() !== null;
  const mutate = (operation: () => boolean): boolean => ready() && operation();
  return {
    status(): 'closed' | 'stale' | 'invalid-layout' | 'ready' {
      if (disposed) return 'closed';
      if (!current(binding)) return 'stale';
      return layout.prepare() ? 'ready' : 'invalid-layout';
    },
    prepareLayout: layout.prepare,
    createLayoutJobs<T>(render: (inputs: CollaborativeLayoutInputs, signal: AbortSignal) => Promise<T>) {
      if (!current(binding)) return null;
      const jobs = createPublicationLayoutJobs(binding.document, layout.prepare, render);
      const dispose = () => { jobs.dispose(); jobDisposers.delete(dispose); };
      jobDisposers.add(dispose);
      return { ...jobs, dispose };
    },
    prepareConflictReview: createPublicationConflictReview(binding, current, pages).prepare,
    setStyle(...args: Parameters<typeof styles.set>): boolean { return mutate(() => styles.set(...args)); },
    setCell(...args: Parameters<typeof tables.set>): boolean { return mutate(() => tables.set(...args)); },
    setPage(...args: Parameters<typeof pages.set>): boolean { return mutate(() => pages.set(...args)); },
    setFrame(...args: Parameters<typeof frames.set>): boolean { return mutate(() => frames.set(...args)); },
    // Recovery may be necessary precisely when the combined projection is invalid.
    repairPage(...args: Parameters<typeof pages.repair>): boolean { return current(binding) && pages.repair(...args); },
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    undo: history.undo,
    redo: history.redo,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      guard.invalidate();
      for (const dispose of jobDisposers) dispose();
      history.dispose();
    },
  };
}
