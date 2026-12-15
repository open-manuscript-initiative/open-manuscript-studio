import type { VectorArtboard } from '../model/imageEditing';
import type { VectorDocumentView } from './vectorDocumentEditing';

export type DrawingUnit = 'px' | 'mm' | 'pt';
export type FrameSize = { widthMm: number; heightMm: number };
export const pixelsPerUnit = { px: 1, mm: 96 / 25.4, pt: 96 / 72 };
export const frameArtboard = (frame: FrameSize): VectorArtboard => ({
  width: frame.widthMm * pixelsPerUnit.mm, height: frame.heightMm * pixelsPerUnit.mm,
});

// Coordinates used by the overlay are in the outer viewBox, after the root
// transform. Map its letterboxing or clipping to distances from the paper edge.
export function paperMapping(view: Pick<VectorDocumentView, 'width' | 'height' | 'viewBox' | 'preserveAspectRatio'>) {
  const box = view.viewBox;
  let sx = view.width / box.width, sy = view.height / box.height;
  const align = view.preserveAspectRatio;
  if (!align.includes('none')) sx = sy = align.includes('slice') ? Math.max(sx, sy) : Math.min(sx, sy);
  const x = (view.width - box.width * sx) * (align.includes('xMid') ? .5 : align.includes('xMax') ? 1 : 0) - box.x * sx;
  const y = (view.height - box.height * sy) * (align.includes('YMid') ? .5 : align.includes('YMax') ? 1 : 0) - box.y * sy;
  return { sx, sy, x, y };
}

export function drawingScale(view: VectorDocumentView, unit: DrawingUnit) {
  const map = paperMapping(view), factor = pixelsPerUnit[unit];
  function axis(field: 'x' | 'y' | 'width' | 'height') {
    const scale = field === 'x' || field === 'width' ? map.sx : map.sy;
    return { scale, origin: field === 'x' || field === 'y' ? map[field] : 0 };
  }
  return {
    display(field: 'x' | 'y' | 'width' | 'height', value: number) {
      const { scale, origin } = axis(field);
      return (value * scale + origin) / factor;
    },
    local(field: 'x' | 'y' | 'width' | 'height', value: number) {
      const { scale, origin } = axis(field);
      return (value * factor - origin) / scale;
    },
  };
}

/** Choose 1, 2 or 5 times a power of ten, independent of scroll position.
 * Only visible ticks are generated, even for large zoomed drawings. */
export function rulerTicks(length: number, screen: number, offset: number, visible: number) {
  const ticks: { at: number; label?: string }[] = [];
  if (!(screen > 0 && length > 0 && visible > 0)) return ticks;
  const scale = screen / length, desired = 65 / scale;
  const base = Math.pow(10, Math.floor(Math.log10(desired)));
  const major = [1, 2, 5, 10].find(n => n * base >= desired)! * base;
  const step = major / 5;
  const first = Math.max(0, Math.ceil(-offset / scale / step));
  const last = Math.min(Math.floor(length / step + 1e-8), Math.floor((visible - offset) / scale / step));
  for (let index = first; index <= last && ticks.length < 1024; index++) {
    ticks.push({ at: offset + index * step * scale, label: index % 5 ? undefined : String(Number((index * step).toPrecision(8))) });
  }
  return ticks;
}
