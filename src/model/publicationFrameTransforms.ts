import type { FramePoint, PublicationFrame } from './publicationFrames';

export type FrameTransformAnchor = 'top-left' | 'center' | 'bottom-right';

/** Normalized polygon points use the same coordinate system as the existing
 * frame shape renderer, clipping and text-flow engine. */
export function regularFramePolygon(sides: number): FramePoint[] {
  if (!Number.isInteger(sides) || sides < 3 || sides > 128) throw new Error('Invalid polygon side count.');
  return Array.from({ length: sides }, (_, index) => {
    const angle = -Math.PI / 2 + 2 * Math.PI * index / sides;
    return { x: 50 + 50 * Math.cos(angle), y: 50 + 50 * Math.sin(angle) };
  });
}

/** Keep the chosen point of the rotated frame fixed in page coordinates.
 * Scale only the frame geometry, not text size or intrinsic graphic size. */
export function scalePublicationFrame(frame: PublicationFrame, factor: number, anchor: FrameTransformAnchor): Partial<PublicationFrame> {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error('Invalid scale.');
  const widthMm = frame.widthMm * factor, heightMm = frame.heightMm * factor;
  if (widthMm < 5 || heightMm < 5 || widthMm > 2000 || heightMm > 2000) throw new Error('Frame size outside bounds.');
  const coefficient = anchor === 'top-left' ? -0.5 : anchor === 'bottom-right' ? 0.5 : 0;
  const radians = (frame.rotation % 360) * Math.PI / 180;
  const dx = coefficient * (frame.widthMm - widthMm), dy = coefficient * (frame.heightMm - heightMm);
  const xMm = frame.xMm + (frame.widthMm - widthMm) / 2 + dx * Math.cos(radians) - dy * Math.sin(radians);
  const yMm = frame.yMm + (frame.heightMm - heightMm) / 2 + dx * Math.sin(radians) + dy * Math.cos(radians);
  if (xMm < -1200 || xMm > 2400 || yMm < -1200 || yMm > 2400) throw new Error('Frame position outside bounds.');
  return { widthMm, heightMm, xMm, yMm };
}

export function rotatePublicationFrame(frame: PublicationFrame, delta: number): Partial<PublicationFrame> {
  if (!Number.isFinite(delta)) throw new Error('Invalid rotation.');
  const rotation = ((frame.rotation % 360 + delta % 360 + 360) % 360 + 360) % 360;
  return { rotation };
}

/** Mirror only the vector outline, not the glyphs or graphic content. */
export function mirrorFrameOutline(frame: PublicationFrame, axis: 'horizontal' | 'vertical'): FramePoint[] {
  if (frame.shape !== 'polygon') throw new Error('A polygon outline is required.');
  return frame.points.map(point => ({ x: axis === 'horizontal' ? 100 - point.x : point.x, y: axis === 'vertical' ? 100 - point.y : point.y }));
}
