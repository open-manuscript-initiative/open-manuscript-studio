import { PUBLICATION_OVERLAY_ROOTS } from './collaborativePublicationSchema';
import * as Y from 'yjs';
import type { CollaborativePublicationBinding } from './collaborativePublicationContract';

const domains = [
  [PUBLICATION_OVERLAY_ROOTS.styles, 'omi-publication-style-overlay'],
  [PUBLICATION_OVERLAY_ROOTS.tables, 'omi-publication-table-overlay'],
  [PUBLICATION_OVERLAY_ROOTS.pages, 'omi-publication-page-overlay'],
  [PUBLICATION_OVERLAY_ROOTS.frames, 'omi-publication-frame-overlay'],
] as const;

/** Detached local history for publication overlays only. Text remains under
 * its existing editor undo owner. Instantiate once before the first edit.
 * Remote transactions are not tracked; Yjs resolves concurrent key changes.
 * A subsequent projection must still validate cross-property invariants. */
export function createCollaborativePublicationUndo(
  binding: CollaborativePublicationBinding,
  isCurrent: (binding: CollaborativePublicationBinding) => boolean,
) {
  if (!isCurrent(binding)) return null;
  let manager: Y.UndoManager;
  try {
    manager = new Y.UndoManager(domains.map(([root]) => binding.document.getMap(root)), {
      trackedOrigins: new Set(domains.map(([, origin]) => origin)),
      captureTimeout: 0,
    });
  } catch { return null; }
  let disposed = false;
  const usable = () => !disposed && isCurrent(binding);
  return {
    canUndo: () => usable() && manager.undoStack.length > 0,
    canRedo: () => usable() && manager.redoStack.length > 0,
    undo(): boolean {
      if (!usable() || !manager.undoStack.length) return false;
      return manager.undo() !== null;
    },
    redo(): boolean {
      if (!usable() || !manager.redoStack.length) return false;
      return manager.redo() !== null;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      manager.destroy();
    },
  };
}
