import { ImageEditingError } from '../model/imageEditing';
import {
  editVectorPathNode, invertVectorMatrix, serializeVectorPath, transformVectorPoint,
  type VectorMatrix, type VectorPathSegment,
} from './vectorDocumentEditing';
import type { VectorPoint } from './vectorDrawingTools';

export type EffectHandle = { index: number; point: 'end' | 'control1' | 'control2' };

export const MAX_EFFECT_CANVAS_SEGMENTS = 2048;

// Validate every plotted point before changing the canvas state. A legal
// local coordinate can overflow when composed with an imported transform.
export function checkEffectCanvas(segments: VectorPathSegment[], matrix: VectorMatrix) {
  if (segments.length > MAX_EFFECT_CANVAS_SEGMENTS || !segments.some(part => part.command !== 'M' && part.command !== 'Z'))
    throw new ImageEditingError('invalid-source', 'Choose an editable, nonempty contour.');
  for (const part of segments) {
    if (part.x !== undefined) transformVectorPoint(matrix, part.x, part.y!);
    if (part.x1 !== undefined) transformVectorPoint(matrix, part.x1, part.y1!);
    if (part.x2 !== undefined) transformVectorPoint(matrix, part.x2, part.y2!);
  }
}

export function effectHandlePoint(segments: VectorPathSegment[], handle: EffectHandle): VectorPoint {
  const part = segments[handle.index];
  const x = handle.point === 'control1' ? part?.x1 : handle.point === 'control2' ? part?.x2 : part?.x;
  const y = handle.point === 'control1' ? part?.y1 : handle.point === 'control2' ? part?.y2 : part?.y;
  if (x === undefined || y === undefined) throw new ImageEditingError('invalid-source', 'Select a point on the contour.');
  return { x, y };
}

export function translatedEffectPath(segments: VectorPathSegment[], dx: number, dy: number): string {
  return serializeVectorPath(segments.map(segment => {
    const next = { ...segment };
    for (const key of ['x', 'x1', 'x2'] as const) if (next[key] !== undefined) next[key] += dx;
    for (const key of ['y', 'y1', 'y2'] as const) if (next[key] !== undefined) next[key] += dy;
    return next;
  }));
}

/** Coordinate conversions always start from the unmodified gesture snapshot.
 * Translation acts on points and controls, never on arc radii or angles. */
export function moveEffectPoint(segments: VectorPathSegment[], matrix: VectorMatrix, handle: EffectHandle,
  destination: VectorPoint, whole: boolean): string {
  const local = transformVectorPoint(invertVectorMatrix(matrix), destination.x, destination.y);
  const from = effectHandlePoint(segments, handle);
  if (whole) return translatedEffectPath(segments, local.x - from.x, local.y - from.y);
  return serializeVectorPath(editVectorPathNode(segments, handle.index, handle.point, local.x, local.y));
}
