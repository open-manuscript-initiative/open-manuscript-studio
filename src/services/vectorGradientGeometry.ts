import { ImageEditingError } from '../model/imageEditing';
import { checkedGradient, type VectorGradient, type VectorGradientCoordinate, type VectorGradientStop } from './vectorDefinitions';
import { invertVectorMatrix, multiplyVectorMatrices, parseVectorTransform, svgLengthFactor, transformVectorPoint,
  type VectorElementInfo, type VectorMatrix } from './vectorDocumentEditing';
import type { VectorPoint } from './vectorDrawingTools';

export type GradientHandle = 'start' | 'end' | 'centre' | 'focus' | 'radius' | 'inner';
export interface GradientSpace {
  matrix: VectorMatrix; inverse: VectorMatrix; width: number; height: number;
}
export interface GradientGeometry {
  handles: Partial<Record<GradientHandle, VectorPoint>>;
  axis: [VectorPoint, VectorPoint];
  circles: { x: number; y: number; r: number }[];
}

function unavailable(): never {
  throw new ImageEditingError('unsupported-source', 'Choose an unlocked shape with a reliable gradient coordinate space.');
}

/** SVG applies gradientTransform in paint space, before scaling to the
 * untransformed shape's box. Using the selection bounds loses rotation. */
export function gradientSpace(target: VectorElementInfo, gradient: VectorGradient): GradientSpace {
  if (target.locked || target.hidden || !['rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline', 'path', 'text'].includes(target.tag))
    unavailable();
  const relative = gradient.units === 'objectBoundingBox';
  const bounds = relative ? target.geometryBox : target.viewport;
  if (!bounds || !bounds.width || !bounds.height) unavailable();
  const { width, height, x, y } = bounds;
  const local = relative ? multiplyVectorMatrices(target.matrix, [width, 0, 0, height, x, y]) : target.matrix;
  const matrix = multiplyVectorMatrices(local, parseVectorTransform(checkedGradient(gradient).transform));
  const space = { matrix, inverse: invertVectorMatrix(matrix), width: relative ? 1 : width, height: relative ? 1 : height };
  gradientGeometry(space, gradient);
  return space;
}

function lengths(space: GradientSpace) {
  function length(value: VectorGradientCoordinate, reference: number) {
    const unit = /[a-z%]+$/i.exec(String(value).trim())?.[0] ?? '';
    const scale = svgLengthFactor(unit, reference);
    return {
      value: Number.parseFloat(String(value)) * scale,
      // Preserve the imported unit on each individual edited attribute.
      write: (n: number) => String(Number((n / scale).toPrecision(12))) + unit,
    };
  }
  return {
    x: (n: VectorGradientCoordinate) => length(n, space.width),
    y: (n: VectorGradientCoordinate) => length(n, space.height),
    r: (n: VectorGradientCoordinate) => length(n, Math.hypot(space.width, space.height) / Math.SQRT2),
  };
}

export function gradientGeometry(space: GradientSpace, gradient: VectorGradient): GradientGeometry {
  const { x, y, r } = lengths(space);
  const world = (a: number, b: number) => transformVectorPoint(space.matrix, a, b);
  if (gradient.kind === 'linear') {
    const start = world(x(gradient.x1).value, y(gradient.y1).value);
    const end = world(x(gradient.x2).value, y(gradient.y2).value);
    return { handles: { start, end }, axis: [start, end], circles: [] };
  }
  const cx = x(gradient.cx).value, cy = y(gradient.cy).value, radius = r(gradient.r).value;
  const fx = x(gradient.fx).value, fy = y(gradient.fy).value, inner = r(gradient.fr).value;
  const outerPoint = world(cx + radius, cy);
  // Off-centre radial stops interpolate between two circles, not from
  // the centre of the outer ellipse. Their positive-X points form a rail.
  return {
    handles: { centre: world(cx, cy), focus: world(fx, fy), radius: outerPoint, inner: world(fx, fy - inner) },
    axis: [world(fx + inner, fy), outerPoint],
    circles: [{ x: cx, y: cy, r: radius }, { x: fx, y: fy, r: inner }],
  };
}

export function moveGradientHandle(space: GradientSpace, gradient: VectorGradient, handle: GradientHandle | 'move',
  point: VectorPoint): VectorGradient {
  const { x, y, r } = lengths(space);
  const to = transformVectorPoint(space.inverse, point.x, point.y);
  const g = gradient;
  let next: VectorGradient;
  if (g.kind === 'linear') {
    const x1 = x(g.x1), y1 = y(g.y1), x2 = x(g.x2), y2 = y(g.y2);
    if (handle === 'move') next = { ...g, x1: x1.write(to.x), y1: y1.write(to.y),
      x2: x2.write(x2.value + to.x - x1.value), y2: y2.write(y2.value + to.y - y1.value) };
    else if (handle === 'start') next = { ...g, x1: x1.write(to.x), y1: y1.write(to.y) };
    else if (handle === 'end') next = { ...g, x2: x2.write(to.x), y2: y2.write(to.y) };
    else unavailable();
  } else {
    const cx = x(g.cx), cy = y(g.cy), fx = x(g.fx), fy = y(g.fy);
    if (handle === 'move' || handle === 'centre') next = { ...g, cx: cx.write(to.x), cy: cy.write(to.y),
      fx: fx.write(fx.value + to.x - cx.value), fy: fy.write(fy.value + to.y - cy.value) };
    else if (handle === 'focus') next = { ...g, fx: fx.write(to.x), fy: fy.write(to.y) };
    else if (handle === 'radius') next = { ...g, r: r(g.r).write(Math.hypot(to.x - cx.value, to.y - cy.value)) };
    else if (handle === 'inner') next = { ...g, fr: r(g.fr).write(Math.hypot(to.x - fx.value, to.y - fy.value)) };
    else unavailable();
  }
  const checked = checkedGradient(next);
  gradientGeometry(space, checked);
  return checked;
}

export function gradientOffset(axis: GradientGeometry['axis'], point: VectorPoint): number {
  const [a, b] = axis, dx = b.x - a.x, dy = b.y - a.y;
  const square = dx * dx + dy * dy;
  if (!Number.isFinite(square) || square < 1e-18) unavailable();
  const value = ((point.x - a.x) * dx + (point.y - a.y) * dy) / square;
  if (!Number.isFinite(value)) unavailable();
  return Math.min(1, Math.max(0, value));
}

export function changeGradientStop(g: VectorGradient, index: number, patch: Partial<VectorGradientStop>): VectorGradient {
  if (!g.stops[index]) unavailable();
  const stop = { ...g.stops[index], ...patch };
  // Allow coincident stops for hard edges, but never silently swap colours.
  stop.offset = Math.max(g.stops[index - 1]?.offset ?? 0, Math.min(g.stops[index + 1]?.offset ?? 1, stop.offset));
  return checkedGradient({ ...g, stops: g.stops.map((s, i) => i === index ? stop : s) });
}
