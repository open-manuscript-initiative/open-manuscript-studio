import type { EditorView } from '@tiptap/pm/view';
import type { VolumePointerHit } from './volumePointerSelection';
import type { VolumeSelection } from './volumeSelection';

export interface VolumeSelectionView {
  readonly rootSectionId: string;
  readonly identity: object;
  readonly view: EditorView;
}

/** Hit only a real, visible editor, not nearby pagination chrome or a nested
 * interactive widget. Coordinate mapping remains ProseMirror's responsibility. */
export function resolveVolumePointerHit(owners: readonly VolumeSelectionView[],
  target: Element | null, x: number, y: number): VolumePointerHit | null {
  if (!target || !Number.isFinite(x) || !Number.isFinite(y)
    || target.closest('button, input, textarea, select, [contenteditable="false"], [hidden], [inert]')) return null;
  const matches = owners.filter(owner => owner.view.dom.isConnected && owner.view.dom.contains(target)
    && !owner.view.dom.closest('[hidden], [inert]'));
  if (matches.length !== 1) return null;
  const owner = matches[0]!;
  try {
    const position = owner.view.posAtCoords({ left: x, top: y })?.pos;
    const doc = owner.view.state.doc;
    if (position === undefined || !Number.isSafeInteger(position) || position < 0 || position > doc.content.size) return null;
    return { point: { rootSectionId: owner.rootSectionId, position }, owner: owner.identity, doc };
  } catch { return null; }
}

export function volumePointerHitIsCurrent(hit: VolumePointerHit, owners: readonly VolumeSelectionView[]): boolean {
  const matches = owners.filter(owner => owner.rootSectionId === hit.point.rootSectionId);
  const owner = matches[0];
  return Boolean(matches.length === 1 && owner && owner.identity === hit.owner && owner.view.dom.isConnected
    && !owner.view.dom.closest('[hidden], [inert]') && owner.view.state.doc === hit.doc);
}

/** Build DOM ranges without changing native selection, editor state or markup.
 * The caller may use CSS Custom Highlight or another presentation adapter.
 * A missing/stale owner rejects the entire selection, never a partial render. */
export function buildVolumeDOMRanges(selection: VolumeSelection, owners: readonly VolumeSelectionView[]): Range[] | null {
  const result: Range[] = [];
  for (const selected of selection.ranges) {
    const matches = owners.filter(owner => owner.rootSectionId === selected.rootSectionId);
    const owner = matches[0];
    if (matches.length !== 1 || !owner || owner.identity !== selected.identity || owner.view.state.doc !== selected.doc
      || !owner.view.dom.isConnected || owner.view.dom.closest('[hidden], [inert]')) return null;
    if (selected.from === selected.to) continue;
    try {
      const start = owner.view.domAtPos(selected.from, 1);
      const end = owner.view.domAtPos(selected.to, -1);
      if (!owner.view.dom.contains(start.node) || !owner.view.dom.contains(end.node)) return null;
      const range = owner.view.dom.ownerDocument.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      if (range.collapsed) return null;
      result.push(range);
    } catch { return null; }
  }
  return result;
}
