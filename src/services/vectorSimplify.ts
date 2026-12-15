import { ImageEditingError } from '../model/imageEditing';
import { readVectorPath, transformVectorPoint, type VectorDocumentView, type VectorElementInfo, type VectorPathSegment } from './vectorDocumentEditing';
import { paperMapping } from './vectorMeasurements';

type Point = { x: number; y: number };
export interface Simplification {
  segments: VectorPathSegment[];
  before: number;
  after: number;
}

/** Measure on the artboard, in CSS pixels, independently of screen zoom.
 * An entire Bézier lies inside its control polygon. Only replace a span
 * when every control point lies in the tolerance capsule of the chord.
 * Arcs are barriers and marker tangents stay attached to their end nodes. */
export function simplifyVectorPath(view: VectorDocumentView, item: VectorElementInfo, tolerance: number): Simplification {
  const { attributes, matrix } = item;
  if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 100 ||
      !['path', 'polygon', 'polyline'].includes(item.tag) || item.hidden || item.locked ||
      (attributes['marker-mid'] ?? 'none') !== 'none') {
    throw new ImageEditingError('unsupported-source', 'The selected path or tolerance is not suitable for simplification.');
  }
  const input = item.path ?? readVectorPath('M' + (attributes.points ?? '') + (item.tag === 'polygon' ? ' Z' : ''));
  const { sx, sy } = paperMapping(view);
  const project = (x: number, y: number): Point => {
    const point = transformVectorPoint(matrix, x, y);
    return { x: point.x * sx, y: point.y * sy };
  };
  const endpoints = input.map(p => p.command === 'Z' ? undefined : project(p.x!, p.y!));
  const controls = input.map((p, index) => {
    const pts: Point[] = [];
    if (p.command === 'C' || p.command === 'Q') pts.push(project(p.x1!, p.y1!));
    if (p.command === 'C') pts.push(project(p.x2!, p.y2!));
    if (endpoints[index]) pts.push(endpoints[index]!);
    return pts;
  });
  const result: VectorPathSegment[] = [];

  function reduce(start: number, end: number) {
    if (end <= start) return;
    if (end === start + 1) { result.push(input[end]!); return; }
    const a = endpoints[start]!, b = endpoints[end]!, dx = b.x - a.x, dy = b.y - a.y;
    const length2 = dx * dx + dy * dy;
    let maximum = tolerance * tolerance, split = 0, previous = 0;
    for (let i = start + 1; i <= end; i++) {
      for (const point of controls[i]!) {
        const x = point.x - a.x, y = point.y - a.y;
        const t = length2 ? (x * dx + y * dy) / length2 : 0;
        // A reversal can retrace a stroke or form a loop, even if collinear.
        if (t < previous - 1e-10 || t > 1 + 1e-10) { split = Math.max(start + 1, i - 1); maximum = Infinity; }
        previous = t;
        const distance2 = (x - t * dx) ** 2 + (y - t * dy) ** 2;
        if (distance2 > maximum) { maximum = distance2; split = i; }
      }
    }
    if (!split && length2 > 0) {
      result.push({ command: 'L', x: input[end]!.x, y: input[end]!.y });
      return;
    }
    // Keep recursion logarithmic even on adversarial sawtooth paths.
    const inset = Math.ceil((end - start) / 4);
    split = Math.max(start + inset, Math.min(end - inset, split || Math.floor((start + end) / 2)));
    reduce(start, split); reduce(split, end);
  }

  for (let start = 0; start < input.length;) {
    if (input[start]!.command !== 'M') {
      throw new ImageEditingError('unsupported-source', 'A subpath must start with a move.');
    }
    let end = start + 1;
    while (end < input.length && input[end]!.command !== 'M' && input[end]!.command !== 'Z') end++;
    const closed = input[end]?.command === 'Z';
    const offset = result.length;
    result.push(input[start]!);
    let span = start;
    for (let i = start + 1; i < end; i++) {
      if (input[i]!.command === 'A' || (i === start + 1 && (attributes['marker-start'] ?? 'none') !== 'none')
          || (i === end - 1 && (attributes['marker-end'] ?? 'none') !== 'none')) {
        reduce(span, i - 1);
        result.push(input[i]!);
        span = i;
      }
    }
    reduce(span, end - 1);
    if (closed || (end > start + 1 && input[start]!.x === input[end - 1]!.x && input[start]!.y === input[end - 1]!.y)) {
      // A tiny hole must not collapse to a segment or reverse its winding.
      const original = input.slice(start, end), simplified = result.slice(offset);
      if (simplified.length < original.length && (simplified.length < 3 || area(original) * area(simplified) <= 0)) {
        result.length = offset;
        for (const segment of original) result.push(segment);
      }
    }
    if (closed) result.push(input[end]!);
    start = end + Number(closed);
  }
  const count = (path: VectorPathSegment[]) => path.filter(p => p.command !== 'Z').length;
  return { segments: result, before: count(input), after: count(result) };
}

function area(nodes: VectorPathSegment[]) {
  let total = 0;
  const origin = nodes[0]!;
  for (let i = 2; i < nodes.length; i++) {
    const p = nodes[i - 1]!, q = nodes[i]!;
    total += (p.x! - origin.x!) * (q.y! - origin.y!) - (p.y! - origin.y!) * (q.x! - origin.x!);
  }
  return total / 2;
}
