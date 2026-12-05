import { Selection } from '@tiptap/pm/state';
import type { VolumeSelection, VolumeSelectionOwner, VolumeSelectionPoint } from './volumeSelection';

type Direction = -1 | 1;

/** Move to the first/last native text cursor in the adjacent canonical study.
 * No document mutations, synthetic caret movement or native selection dispatch.
 * Whole-study extension is explicit; character-level bidi and vertical cursor
 * movement remain native and are not approximated with numeric offsets. */
export function adjacentStudyPoint(owners: readonly VolumeSelectionOwner[],
  point: VolumeSelectionPoint, direction: Direction): VolumeSelectionPoint | null {
  const index = owners.findIndex(owner => owner.rootSectionId === point.rootSectionId);
  if (index < 0 || !Number.isSafeInteger(point.position) || point.position < 0
    || point.position > owners[index]!.doc.content.size) return null;
  const adjacent = owners[index + direction];
  if (!adjacent) return null;
  const selection = Selection.findFrom(adjacent.doc.resolve(direction === 1 ? 0 : adjacent.doc.content.size), direction, true);
  return selection ? { rootSectionId: adjacent.rootSectionId, position: selection.head } : null;
}

export function extendVolumeSelectionByStudy(owners: readonly VolumeSelectionOwner[],
  nativeAnchor: VolumeSelectionPoint, previous: VolumeSelection | null, direction: Direction,
  select: (anchor: VolumeSelectionPoint, head: VolumeSelectionPoint) => VolumeSelection | null): VolumeSelection | null {
  const anchor = previous?.anchor ?? nativeAnchor;
  const head = previous?.head ?? nativeAnchor;
  const next = adjacentStudyPoint(owners, head, direction);
  if (!next || next.rootSectionId === anchor.rootSectionId) return null;
  return select(anchor, next);
}

export function volumeSelectionKeyDirection(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'isComposing' | 'repeat'>): Direction | null {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.isComposing || event.repeat) return null;
  return event.key === 'PageDown' ? 1 : event.key === 'PageUp' ? -1 : null;
}
