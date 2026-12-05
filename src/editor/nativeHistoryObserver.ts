import { undoDepth, redoDepth } from '@tiptap/pm/history';
import type { EditorState, Transaction } from '@tiptap/pm/state';

export type NativeHistoryObservation = 'none' | 'event' | 'group-candidate' | 'undo' | 'redo' | 'ambiguous';

/** Classify a complete applied transaction batch, including appended changes.
 * Depth alone cannot prove grouping or pruning; ambiguous edits fail closed.
 * This is an observer, never a dispatcher or a history implementation.
 */
export function observeNativeHistory(before: EditorState, after: EditorState,
  transactions: readonly Transaction[]): NativeHistoryObservation {
  const u = undoDepth(before), r = redoDepth(before);
  const du = undoDepth(after) - u, dr = redoDepth(after) - r;
  const changed = transactions.some(tr => tr.docChanged);
  if (!changed && du === 0 && dr === 0) return 'none';
  if (!changed || transactions.some(tr => tr.docChanged && tr.getMeta('addToHistory') === false)) return 'ambiguous';
  if (du === -1 && dr === 1 && transactions.length === 1) return 'undo';
  if (du === 1 && dr === -1 && transactions.length === 1) return 'redo';
  if (du === 1 && redoDepth(after) === 0 && transactions.length === 1) return 'event';
  // Equal depths can also indicate history pruning. The caller must bound
  // the accepted depth and verify that the latest global owner matches.
  if (du === 0 && dr === 0 && u > 0 && r === 0 && transactions.length === 1) return 'group-candidate';
  return 'ambiguous';
}
