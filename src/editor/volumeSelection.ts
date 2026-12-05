import type { Node } from '@tiptap/pm/model';
import type { WorkspaceDocumentIdentity } from '../workspace/documentSession';

export interface VolumeSelectionOwner {
  readonly rootSectionId: string;
  readonly identity: object;
  readonly doc: Node;
}
export interface VolumeSelectionPoint {
  readonly rootSectionId: string;
  readonly position: number;
}
export interface VolumeSelectionRange extends VolumeSelectionOwner {
  readonly from: number;
  readonly to: number;
}
export interface VolumeSelection {
  readonly identity: WorkspaceDocumentIdentity;
  readonly anchor: VolumeSelectionPoint;
  readonly head: VolumeSelectionPoint;
  readonly direction: 'forward' | 'backward';
  readonly ranges: readonly VolumeSelectionRange[];
}
function validPoint(point: VolumeSelectionPoint, owner: VolumeSelectionOwner): boolean {
  return Number.isSafeInteger(point.position) && point.position >= 0 && point.position <= owner.doc.content.size;
}

/** Logical selection across canonical study order. No native selection,
 * mutation, mounting or history entry is produced by this model. */
export function createVolumeSelection(identity: WorkspaceDocumentIdentity, owners: readonly VolumeSelectionOwner[],
  anchor: VolumeSelectionPoint, head: VolumeSelectionPoint): VolumeSelection | null {
  if (!identity.tabId || !identity.manuscriptId || owners.length < 2
    || owners.some(owner => !owner.rootSectionId)
    || new Set(owners.map(owner => owner.rootSectionId)).size !== owners.length
    || new Set(owners.map(owner => owner.identity)).size !== owners.length) return null;
  const a = owners.findIndex(owner => owner.rootSectionId === anchor.rootSectionId);
  const h = owners.findIndex(owner => owner.rootSectionId === head.rootSectionId);
  if (a < 0 || h < 0 || a === h || !validPoint(anchor, owners[a]!) || !validPoint(head, owners[h]!)) return null;
  const forward = a < h;
  const first = forward ? anchor : head, last = forward ? head : anchor;
  const ranges = owners.slice(Math.min(a, h), Math.max(a, h) + 1).map((owner, index, selected) => Object.freeze({
    ...owner, from: index === 0 ? first.position : 0,
    to: index === selected.length - 1 ? last.position : owner.doc.content.size,
  }));
  return Object.freeze({ identity: Object.freeze({ ...identity }), anchor: Object.freeze({ ...anchor }),
    head: Object.freeze({ ...head }), direction: forward ? 'forward' : 'backward', ranges: Object.freeze(ranges) });
}

/** Revalidate every selected owner and its exact immutable document snapshot.
 * Selection-only native transactions may retain the same document. */
export function volumeSelectionIsCurrent(selection: VolumeSelection, identity: WorkspaceDocumentIdentity,
  owners: readonly VolumeSelectionOwner[]): boolean {
  if (selection.identity.tabId !== identity.tabId || selection.identity.manuscriptId !== identity.manuscriptId) return false;
  const current = createVolumeSelection(identity, owners, selection.anchor, selection.head);
  return Boolean(current && current.ranges.length === selection.ranges.length
    && current.ranges.every((range, index) => {
      const previous = selection.ranges[index]!;
      return range.rootSectionId === previous.rootSectionId && range.identity === previous.identity
        && range.doc === previous.doc && range.from === previous.from && range.to === previous.to;
    }));
}
