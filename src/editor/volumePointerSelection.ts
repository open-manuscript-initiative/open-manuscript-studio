import type { VolumeSelection, VolumeSelectionPoint } from './volumeSelection';

export interface VolumePointerHit {
  readonly point: VolumeSelectionPoint;
  readonly owner: object;
  readonly doc: object;
}
export interface VolumePointerPort {
  hit(x: number, y: number): VolumePointerHit | null;
  isCurrent(hit: VolumePointerHit): boolean;
  select(anchor: VolumeSelectionPoint, head: VolumeSelectionPoint): VolumeSelection | null;
  clear(): void;
}
type PointerInput = Pick<PointerEvent, 'pointerId' | 'pointerType' | 'isPrimary' | 'button' | 'buttons' | 'clientX' | 'clientY' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>;

/** Gesture controller only. Host must scope events to the active surface,
 * resolve coordinates through the live editor views and render the result.
 * Native same-owner selection remains authoritative until a valid crossing. */
export function createVolumePointerSelection(port: VolumePointerPort) {
  let drag: { id: number; anchor: VolumePointerHit; crossed: boolean } | null = null;
  function cancel() { drag = null; port.clear(); }
  return {
    start(event: PointerInput): boolean {
      cancel();
      if (!event.isPrimary || event.pointerType !== 'mouse' || event.button !== 0
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
      const anchor = port.hit(event.clientX, event.clientY);
      if (!anchor || !port.isCurrent(anchor)) return false;
      drag = { id: event.pointerId, anchor, crossed: false };
      return true;
    },
    move(event: PointerInput): boolean {
      if (!drag || event.pointerId !== drag.id) return false;
      if (!(event.buttons & 1) || !port.isCurrent(drag.anchor)) { cancel(); return false; }
      const hit = port.hit(event.clientX, event.clientY);
      if (!hit || !port.isCurrent(hit)) { port.clear(); return drag.crossed; }
      if (hit.owner === drag.anchor.owner || hit.point.rootSectionId === drag.anchor.point.rootSectionId) {
        port.clear(); return drag.crossed;
      }
      const selection = port.select(drag.anchor.point, hit.point);
      if (!selection) { port.clear(); return drag.crossed; }
      drag.crossed = true;
      return true;
    },
    finish(event: PointerInput): boolean {
      if (!drag || event.pointerId !== drag.id) return false;
      const crossed = drag.crossed;
      const hit = port.hit(event.clientX, event.clientY);
      if (!crossed || !port.isCurrent(drag.anchor) || !hit || !port.isCurrent(hit)
        || hit.owner === drag.anchor.owner || hit.point.rootSectionId === drag.anchor.point.rootSectionId
        || !port.select(drag.anchor.point, hit.point)) port.clear();
      drag = null;
      return crossed;
    },
    cancel,
  };
}
