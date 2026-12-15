import { ImageEditingError } from '../model/imageEditing';
import type { VectorMatrix, VectorPathSegment } from './vectorDocumentEditing';
import type { VectorPoint } from './vectorDrawingTools';

type Path = readonly VectorPathSegment[];
export type HandleSide = 'incoming' | 'outgoing';
export type HandleMode = 'free' | 'smooth' | 'symmetric';
export interface BezierEdge {
  index: number;
  command: VectorPathSegment['command'];
  start: VectorPoint;
  end: VectorPoint;
  control?: { key: 'control1' | 'control2'; position: VectorPoint };
}
export interface BezierJunction {
  anchor: VectorPoint;
  incoming?: BezierEdge;
  outgoing?: BezierEdge;
}

function unsupported(): never {
  throw new ImageEditingError('unsupported-source', 'Choose a node with editable Bézier handles.');
}
function checked(x: number, y: number): VectorPoint {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new ImageEditingError('invalid-source', 'Invalid handle coordinates.');
  return { x, y };
}
const point = (s: VectorPathSegment) => checked(s.x!, s.y!);
const same = (a: VectorPoint, b: VectorPoint) => a.x === b.x && a.y === b.y;

/** A handle belongs to the selected anchor, even when stored on the next
 * segment or on a cubic returning to the first node of a closed counter. */
export function bezierJunction(path: Path, index: number): BezierJunction | undefined {
  const selected = path[index];
  if (!Number.isSafeInteger(index) || !selected || selected.command === 'Z') return;
  const anchor = point(selected);
  let first = index, afterClose = false;
  while (first > 0 && path[first]!.command !== 'M') {
    if (path[first - 1]!.command === 'Z') afterClose = true;
    first--;
  }
  const origin = path[first]!;
  // An explicit drawing command after Z starts a new contour at the old
  // origin. Do not bind it across a close command.
  if (origin.command !== 'M') return;
  const seam = !afterClose && index !== first && path[index + 1]?.command === 'Z' && same(anchor, point(origin));
  let left = index;
  const right = seam ? first + 1 : index + 1;
  if (index === first) {
    let stop = first + 1;
    while (stop < path.length && !['Z', 'M'].includes(path[stop]!.command)) stop++;
    if (path[stop]?.command === 'Z' && stop > first + 1) {
      left = same(point(path[stop - 1]!), anchor) ? stop - 1 : stop;
    }
  }
  function edge(i: number, side: HandleSide): BezierEdge | undefined {
    const s = path[i];
    if (!s || s.command === 'M') return;
    const prior = path[i - 1]!;
    const start = point(prior.command === 'Z' ? origin : prior);
    const end = point(s.command === 'Z' ? origin : s);
    if (s.command === 'Z' && same(start, end)) return;
    const result: BezierEdge = { index: i, command: s.command, start, end };
    if (s.command === 'C' && side === 'incoming') result.control = { key: 'control2', position: checked(s.x2!, s.y2!) };
    else if (s.command === 'C' || s.command === 'Q') result.control = { key: 'control1', position: checked(s.x1!, s.y1!) };
    return result;
  }
  return { anchor, incoming: edge(left, 'incoming'), outgoing: edge(right, 'outgoing') };
}

export function pairedHandles(node: BezierJunction): boolean {
  return node.incoming?.command === 'C' && node.outgoing?.command === 'C';
}
export function canCreateHandles(node: BezierJunction): boolean {
  return [node.incoming, node.outgoing].some(edge => edge && ['L', 'Q', 'Z'].includes(edge.command));
}

export function cubicFromEdge(edge: BezierEdge): VectorPathSegment {
  if (edge.command !== 'Q' && edge.command !== 'L' && edge.command !== 'Z') unsupported();
  const { start, end } = edge, q = edge.control?.position;
  return {
    command: 'C', ...end,
    x1: start.x + (q ? 2 * (q.x - start.x) : end.x - start.x) / 3,
    y1: start.y + (q ? 2 * (q.y - start.y) : end.y - start.y) / 3,
    x2: end.x + (q ? 2 * (q.x - end.x) : start.x - end.x) / 3,
    y2: end.y + (q ? 2 * (q.y - end.y) : start.y - end.y) / 3,
  };
}

/** Elevate lines and quadratics to cubic form without sampling. An implicit
 * closing line becomes an explicit cubic followed by the original Z. */
export function createBezierHandles(path: Path, index: number): VectorPathSegment[] {
  const node = bezierJunction(path, index);
  if (!node || !canCreateHandles(node)) unsupported();
  const result = path.map(s => ({ ...s }));
  for (const edge of [node.incoming, node.outgoing]) {
    if (!edge || edge.command === 'C' || edge.command === 'A') continue;
    const cubic = cubicFromEdge(edge);
    if (edge.command === 'Z') result.splice(edge.index, 0, cubic);
    else result[edge.index] = cubic;
  }
  return result;
}

function canvasVector(matrix: VectorMatrix, anchor: VectorPoint, position: VectorPoint) {
  const x = position.x - anchor.x, y = position.y - anchor.y;
  return checked(matrix[0] * x + matrix[2] * y, matrix[1] * x + matrix[3] * y);
}

export function handleMetrics(matrix: VectorMatrix, anchor: VectorPoint, position: VectorPoint) {
  const { x, y } = canvasVector(matrix, anchor, position);
  const length = Math.hypot(x, y);
  return { length, angle: length ? Math.atan2(y, x) * 180 / Math.PI : 0 };
}

/** Polar fields are in canvas coordinates, just like constrained dragging.
 * Translation is excluded in both directions. SVG positive Y points down. */
export function handlePosition(matrix: VectorMatrix, anchor: VectorPoint, length: number, angle: number) {
  const [a, b, c, d] = matrix, determinant = a * d - b * c;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12 || !Number.isFinite(length) || length < 0 || !Number.isFinite(angle)) unsupported();
  const radians = angle * Math.PI / 180;
  const dx = length * Math.cos(radians), dy = length * Math.sin(radians);
  return checked(anchor.x + (d * dx - c * dy) / determinant, anchor.y + (a * dy - b * dx) / determinant);
}

/** Work from the initial path, never the previous preview. Smooth preserves
 * the opposite handle's displayed length even with a skewed local frame. */
export function moveBezierHandle(path: Path, index: number, side: HandleSide, position: VectorPoint,
  mode: HandleMode, matrix: VectorMatrix, constrain = false): VectorPathSegment[] {
  const node = bezierJunction(path, index);
  if (!node || !node[side]?.control || !['free', 'smooth', 'symmetric'].includes(mode)) unsupported();
  if (mode !== 'free' && !pairedHandles(node)) unsupported();
  const anchor = node.anchor, metrics = handleMetrics(matrix, anchor, position);
  const destination = constrain ? handlePosition(matrix, anchor, metrics.length, Math.round(metrics.angle / 45) * 45) : position;
  const result = path.map(s => ({ ...s }));
  function put(edge: BezierEdge, p: VectorPoint) {
    const target = result[edge.index]!;
    if (edge.control!.key === 'control1') { target.x1 = p.x; target.y1 = p.y; }
    else { target.x2 = p.x; target.y2 = p.y; }
  }
  put(node[side]!, destination);
  const opposite = node[side === 'incoming' ? 'outgoing' : 'incoming'];
  if (opposite?.control && mode !== 'free') {
    const length = handleMetrics(matrix, anchor, destination).length;
    // At zero length the smooth tangent has no direction. Leave the opposite
    // side untouched. Symmetry retracts both handles.
    if (length || mode === 'symmetric') {
      const ratio = mode === 'symmetric' ? 1 : handleMetrics(matrix, anchor, opposite.control.position).length / length;
      put(opposite, checked(anchor.x - (destination.x - anchor.x) * ratio, anchor.y - (destination.y - anchor.y) * ratio));
    }
  }
  return result;
}
