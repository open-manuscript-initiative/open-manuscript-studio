import { ImageEditingError } from '../model/imageEditing';
import type { VectorBounds, VectorDocumentView } from './vectorDocumentEditing';
import { paperMapping } from './vectorMeasurements';

export const shapeKinds = ['polygon', 'star', 'rounded', 'ring', 'sector', 'arc'] as const;
export type ShapeKind = typeof shapeKinds[number];
export interface ShapeSettings {
  kind: ShapeKind;
  sides: number;
  inner: number;
  angle: number;
  sweep: number;
  corner: number;
}
export interface VectorShape extends ShapeSettings { box: VectorBounds }

export const defaultShape: ShapeSettings = { kind: 'polygon', sides: 5, inner: 45, angle: -90, sweep: 120, corner: 25 };

/** A physical circle remains circular even on an anisotropic SVG viewBox. */
export function shapeBox(view: VectorDocumentView): VectorBounds {
  const { sx, sy, x, y } = paperMapping(view);
  const size = Math.min(view.width, view.height) * .45;
  return { x: ((view.width - size) / 2 - x) / sx, y: ((view.height - size) / 2 - y) / sy,
    width: size / sx, height: size / sy };
}

const within = (value: number, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max;
const format = (n: number) => String(Number(n.toFixed(8)));

export function shapePathData({ kind, box, sides, inner, angle, sweep, corner }: VectorShape): string {
  if (!shapeKinds.includes(kind) || !Number.isInteger(sides) || !within(sides, 3, 64) ||
      !within(inner, 1, 99) || !within(angle, -360, 360) || !within(sweep, 1, 359) || !within(corner, 0, 100) ||
      !box || !within(box.x, -1e7, 1e7) || !within(box.y, -1e7, 1e7) ||
      !within(box.width, 1e-5, 1e7) || !within(box.height, 1e-5, 1e7)) {
    throw new ImageEditingError('unsupported-source', 'Invalid shape dimensions or parameters.');
  }
  const { x, y, width, height } = box, rx = width / 2, ry = height / 2;
  const cx = x + rx, cy = y + ry;
  const pair = (a: number, b: number) => format(a) + ' ' + format(b);
  const polar = (degrees: number, radius = 1) => {
    const radians = degrees * Math.PI / 180;
    return pair(cx + rx * radius * Math.cos(radians), cy + ry * radius * Math.sin(radians));
  };
  if (kind === 'star' || kind === 'polygon') {
    const count = kind === 'star' ? sides * 2 : sides;
    return Array.from({ length: count }, (_, i) => (i ? 'L' : 'M') +
      polar(angle + i * 360 / count, kind === 'star' && i % 2 ? inner / 100 : 1)).join(' ') + ' Z';
  }
  if (kind === 'rounded') {
    const a = rx * corner / 100, b = ry * corner / 100;
    const turn = 'A' + pair(a, b) + ' 0 0 1 ';
    const right = x + width, bottom = y + height;
    if (!corner) return ['M' + pair(x, y), 'L' + pair(right, y), 'L' + pair(right, bottom), 'L' + pair(x, bottom), 'Z'].join(' ');
    return ['M' + pair(x + a, y), 'L' + pair(right - a, y), turn + pair(right, y + b),
      'L' + pair(right, bottom - b), turn + pair(right - a, bottom), 'L' + pair(x + a, bottom),
      turn + pair(x, bottom - b), 'L' + pair(x, y + b), turn + pair(x + a, y), 'Z'].join(' ');
  }
  if (kind === 'ring') {
    // Opposite winding preserves the hole with either SVG fill rule.
    const ellipse = (r: number, direction: number) => {
      const arc = ' A' + pair(rx * r, ry * r) + ' 0 0 ' + direction + ' ';
      return 'M' + polar(0, r) + arc + polar(180, r) + arc + polar(0, r) + ' Z';
    };
    return ellipse(1, 1) + ' ' + ellipse(inner / 100, 0);
  }
  return 'M' + polar(angle) + ' A' + pair(rx, ry) + ' 0 ' + (sweep > 180 ? 1 : 0) + ' 1 ' +
    polar(angle + sweep) + (kind === 'sector' ? ' L' + pair(cx, cy) + ' Z' : '');
}

export const SHAPE_KEY = 'data-omi-vector-shape';
export function shapeMetadata(shape: VectorShape) {
  const { kind, sides, inner, angle, sweep, corner, box } = shape;
  return JSON.stringify([1, kind, sides, inner, angle, sweep, corner, box.x, box.y, box.width, box.height]);
}

/** A node edit detaches the parameter controls. Never overwrite edited geometry
 * using stale metadata, including metadata supplied by an imported drawing. */
export function readShape(attributes: Record<string, string>): VectorShape | undefined {
  const raw = attributes[SHAPE_KEY];
  if (!raw || raw.length > 512) return;
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data) || data.length !== 11 || data[0] !== 1) return;
    const [, kind, sides, inner, angle, sweep, corner, x, y, width, height] = data;
    const shape = { kind, sides, inner, angle, sweep, corner, box: { x, y, width, height } };
    if (shapePathData(shape) === attributes.d) return shape;
  } catch { return; }
}
