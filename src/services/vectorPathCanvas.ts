import { ImageEditingError } from '../model/imageEditing';
import { applyVectorDocumentEdit, assertVectorElementsEditable, inspectVectorDocument, invertVectorMatrix, serializeVectorPath,
  transformVectorPoint, vectorSegmentEvaluator, type VectorPathSegment } from './vectorDocumentEditing';
import type { VectorPoint } from './vectorDrawingTools';
import { VECTOR_PATH_OPERATION_MAX_INPUT_SEGMENTS, type VectorPathEndpoint, type VectorPathOperation } from './vectorPathOperationsProtocol';

export interface CanvasEdge {
  index: number; startIndex: number; endIndex: number; command: VectorPathSegment['command'];
  d: string; at(t: number): VectorPoint; samples: VectorPoint[];
}
export interface CanvasPath {
  id: string; d: string; transform: string; edges: CanvasEdge[]; closed: boolean; compound: boolean;
  start: VectorPoint; end: VectorPoint;
}
export interface PathPosition { edge: CanvasEdge; fraction: number }
export type EndpointPair = [VectorPathEndpoint, VectorPathEndpoint];

export function preparePathCanvas(source: string, ids: readonly string[]): CanvasPath[] {
  if (!ids.length || ids.length > 2 || new Set(ids).size !== ids.length) throw new ImageEditingError('invalid-source', 'Select one or two paths.');
  assertVectorElementsEditable(source, ids);
  const converted = applyVectorDocumentEdit(source, { type: 'convert-to-path', ids: [...ids] });
  const view = inspectVectorDocument(converted);
  let count = 0;
  return ids.map(id => {
    const info = view.elements.find(item => item.id === id);
    if (!info?.path?.length) throw new ImageEditingError('invalid-source', 'Select a geometric path.');
    const { path, matrix } = info;
    invertVectorMatrix(matrix);
    count += path.length;
    if (count > VECTOR_PATH_OPERATION_MAX_INPUT_SEGMENTS) throw new ImageEditingError('source-limit', 'Too many input nodes.');
    const closed = path.at(-1)!.command === 'Z';
    const compound = path.some((s, i) => (i > 0 && s.command === 'M') || (i < path.length - 1 && s.command === 'Z'));
    if (ids.length === 2 && (compound || closed)) throw new ImageEditingError('unsupported-source', 'Select two open paths with one contour each.');
    const edges: CanvasEdge[] = [];
    let origin = 0, previous = 0;
    for (const [index, segment] of path.entries()) {
      if (segment.command === 'M') { origin = previous = index; continue; }
      const startIndex = previous, endIndex = segment.command === 'Z' ? origin : index;
      previous = endIndex;
      const start = { x: path[startIndex]!.x!, y: path[startIndex]!.y! };
      const end = { x: path[endIndex]!.x!, y: path[endIndex]!.y! };
      const evaluate = vectorSegmentEvaluator(start, segment, end);
      const at = (t: number) => {
        const point = evaluate(t);
        return transformVectorPoint(matrix, point.x, point.y);
      };
      // Only hit testing uses samples. The SVG and all edits retain analytic curves.
      const steps = segment.command === 'Z' || segment.command === 'L' ? 1 : 32;
      const samples = Array.from({ length: steps + 1 }, (_, i) => at(i / steps));
      if (samples.every(p => p.x === samples[0]!.x && p.y === samples[0]!.y)) continue;
      const d = serializeVectorPath([{ command: 'M', ...start }, segment.command === 'Z' ? { command: 'L', ...end } : segment]);
      edges.push({ index, command: segment.command, startIndex, endIndex, d, at, samples });
    }
    if (!edges.length) throw new ImageEditingError('invalid-source', 'Select a nonempty drawing segment.');
    return { id, d: serializeVectorPath(path), transform: 'matrix(' + matrix.join(' ') + ')', edges, closed, compound,
      start: edges[0]!.at(0), end: edges.at(-1)!.at(1) };
  });
}

// Work in CSS pixels, including non-uniform SVG viewports. Refine plausible
// candidates on the actual curve before comparing nearby edges of thin glyphs.
export function locatePathPoint(path: CanvasPath, target: VectorPoint, scaleX: number, scaleY: number): PathPosition {
  let edge = path.edges[0]!, fraction = 0, best = Infinity;
  for (const candidate of path.edges) {
    const points = candidate.samples;
    let closest = Infinity, t = 0, longest = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!;
      const dx = (b.x - a.x) * scaleX, dy = (b.y - a.y) * scaleY;
      const x = (target.x - a.x) * scaleX, y = (target.y - a.y) * scaleY;
      const length = dx * dx + dy * dy;
      const u = length ? Math.max(0, Math.min(1, (x * dx + y * dy) / length)) : 0;
      const distance = (x - u * dx) ** 2 + (y - u * dy) ** 2;
      if (distance < closest) { closest = distance; t = (i - 1 + u) / (points.length - 1); }
      longest = Math.max(longest, length);
    }
    if (points.length > 2) {
      // Skip distant curves with a generous margin of one whole sample chord.
      if (Math.sqrt(closest) > Math.sqrt(best) + Math.sqrt(longest)) continue;
      const distance = (u: number) => {
        const p = candidate.at(u);
        return ((target.x - p.x) * scaleX) ** 2 + ((target.y - p.y) * scaleY) ** 2;
      };
      const step = 1 / (points.length - 1);
      let lo = Math.max(0, t - step), hi = Math.min(1, t + step);
      for (let i = 0; i < 42; i++) {
        const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
        if (distance(a) <= distance(b)) hi = b; else lo = a;
      }
      const refined = (lo + hi) / 2;
      if (distance(refined) < distance(t)) t = refined;
      closest = distance(t);
    }
    if (closest < best) { best = closest; edge = candidate; fraction = t; }
    if (best === 0) break;
  }
  return { edge, fraction: Math.round(fraction * 1e9) / 1e9 };
}

export function pathCut(path: CanvasPath, { edge, fraction }: PathPosition): VectorPathOperation | null {
  if (path.compound) return null;
  if (fraction > 0 && fraction < 1) return { type: 'split', nodeIndex: edge.index, fraction };
  const nodeIndex = fraction === 0 ? edge.startIndex : edge.endIndex;
  if (!path.closed && (nodeIndex === path.edges[0]!.startIndex || nodeIndex === path.edges.at(-1)!.endIndex)) return null;
  return { type: 'split', nodeIndex };
}

export function closestEndpoints(first: CanvasPath, second: CanvasPath): EndpointPair {
  let best = Infinity, pair: EndpointPair = ['end', 'start'];
  for (const a of ['end', 'start'] as const) for (const b of ['start', 'end'] as const) {
    const distance = Math.hypot(first[a].x - second[b].x, first[a].y - second[b].y);
    if (distance < best) { best = distance; pair = [a, b]; }
  }
  return pair;
}
