import Clipper from 'clipper-lib';
import { ImageEditingError } from '../model/imageEditing';
import { readVectorPath, serializeVectorPath, transformVectorPoint, type VectorMatrix, type VectorPathSegment } from './vectorDocumentEditing';
import { decodeVectorPathOperationReply, validateVectorPathOperationCoordinates, validateVectorPathOperationRequest,
  VECTOR_PATH_OPERATION_COORDINATE_LIMIT, VECTOR_PATH_OPERATION_INTEGER_SCALE, VECTOR_PATH_OPERATION_MAX_DASHES,
  VECTOR_PATH_OPERATION_MAX_FLATTENED_POINTS, VECTOR_PATH_OPERATION_MAX_OUTPUT_SEGMENTS, VECTOR_PATH_OPERATION_MAX_PATHS,
  VECTOR_PATH_OPERATION_MAX_POLYGON_POINTS, type VectorPathOperationRequest, type VectorPathOperationResult,
  type VectorStrokeGeometry } from './vectorPathOperationsProtocol';

type Point = { x: number; y: number };
type IntegerPoint = { X: number; Y: number };
type Polygon = IntegerPoint[];
interface Contour { segments: VectorPathSegment[]; closed: boolean }
interface Polyline { points: Point[]; closed: boolean; direction?: Point; endDirection?: Point }
const EPS = 1e-9;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const point = (segment: VectorPathSegment): Point => ({ x: segment.x!, y: segment.y! });
const move = (p: Point): VectorPathSegment => ({ command: 'M', ...p });
const line = (p: Point): VectorPathSegment => ({ command: 'L', ...p });
function unsupported(message: string): never { throw new ImageEditingError('unsupported-source', message); }
function limit(message = 'The path operation produces too much geometry. Increase the approximation tolerance or simplify the source.'): never {
  throw new ImageEditingError('output-limit', message);
}
function checkedPoint(p: Point): Point {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || Math.max(Math.abs(p.x), Math.abs(p.y)) > VECTOR_PATH_OPERATION_COORDINATE_LIMIT)
    limit('The resulting path exceeds the supported coordinate range.');
  return p;
}

function contours(segments: VectorPathSegment[]): Contour[] {
  const result: Contour[] = [];
  for (const segment of segments) {
    if (segment.command === 'M') result.push({ segments: [{ ...segment }], closed: false });
    else {
      const current = result.at(-1);
      if (!current || current.closed) unsupported('Start each contour explicitly with a move command after closing the previous contour.');
      current.segments.push({ ...segment });
      if (segment.command === 'Z') current.closed = true;
    }
  }
  if (result.length > VECTOR_PATH_OPERATION_MAX_PATHS) limit('This operation supports at most 128 subpaths.');
  return result;
}

/** An affine map takes an ellipse to another ellipse. Eigenvectors of B·Bᵀ
 * recover its axes, so joins keep SVG arcs exact even under skew/reflection. */
function transformed(segments: VectorPathSegment[], matrix: VectorMatrix): VectorPathSegment[] {
  if (matrix.every((value, index) => value === [1, 0, 0, 1, 0, 0][index])) return segments.map(segment => ({ ...segment }));
  const [a, b, c, d] = matrix, determinant = a * d - b * c;
  const result = segments.map(segment => {
    if (segment.command === 'Z') return { ...segment };
    const end = checkedPoint(transformVectorPoint(matrix, segment.x!, segment.y!));
    if (segment.command === 'C') {
      const p1 = checkedPoint(transformVectorPoint(matrix, segment.x1!, segment.y1!));
      const p2 = checkedPoint(transformVectorPoint(matrix, segment.x2!, segment.y2!));
      return { ...segment, ...end, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
    }
    if (segment.command === 'Q') {
      const p1 = checkedPoint(transformVectorPoint(matrix, segment.x1!, segment.y1!));
      return { ...segment, ...end, x1: p1.x, y1: p1.y };
    }
    if (segment.command === 'A') {
      if (!segment.rx || !segment.ry) return line(end);
      const angle = segment.rotation! * Math.PI / 180, co = Math.cos(angle), si = Math.sin(angle);
      const ux = (a * co + c * si) * segment.rx!, uy = (b * co + d * si) * segment.rx!;
      const vx = (-a * si + c * co) * segment.ry!, vy = (-b * si + d * co) * segment.ry!;
      const xx = ux * ux + vx * vx, xy = ux * uy + vx * vy, yy = uy * uy + vy * vy;
      const major = Math.sqrt((xx + yy + Math.hypot(xx - yy, 2 * xy)) / 2);
      const minor = Math.abs(ux * vy - uy * vx) / major;
      if (!(minor > 0) || !Number.isFinite(major)) unsupported('This arc becomes degenerate under the selected transform.');
      return { ...segment, ...end, rx: major, ry: minor, rotation: Math.atan2(2 * xy, xx - yy) * 90 / Math.PI,
        sweep: (determinant < 0 ? 1 - segment.sweep! : segment.sweep!) as 0 | 1 };
    }
    return { ...segment, ...end };
  });
  validateVectorPathOperationCoordinates(result);
  return result;
}

function reverseOpen(segments: VectorPathSegment[]): VectorPathSegment[] {
  const result = [move(point(segments.at(-1)!))];
  for (let index = segments.length - 1; index > 0; index--) {
    const segment = segments[index]!, end = point(segments[index - 1]!);
    if (segment.command === 'C') result.push({ ...segment, ...end, x1: segment.x2, y1: segment.y2, x2: segment.x1, y2: segment.y1 });
    else if (segment.command === 'A') result.push({ ...segment, ...end, sweep: (1 - segment.sweep!) as 0 | 1 });
    else result.push({ ...segment, ...end });
  }
  return result;
}
function simpleContour(segments: VectorPathSegment[], open = false): Contour {
  const parts = contours(segments);
  if (parts.length !== 1) unsupported('Separate the compound path before editing a single contour.');
  if (open && parts[0]!.closed) unsupported('Join or close operations require open paths.');
  return parts[0]!;
}
function exactOperation(request: VectorPathOperationRequest, paths: VectorPathSegment[][]): string[] {
  const operation = request.operation, first = paths[0]!;
  if (operation.type === 'break-apart') {
    const parts = contours(first);
    if (parts.length < 2) unsupported('This path has only one contour.');
    return parts.map(part => serializeVectorPath(part.segments));
  }
  const contour = simpleContour(first, operation.type === 'join' || operation.type === 'close');
  if (operation.type === 'close') return [serializeVectorPath([...contour.segments, { command: 'Z' }])];
  if (operation.type === 'join') {
    const second = simpleContour(paths[1]!, true).segments;
    const left = operation.firstEndpoint === 'start' ? reverseOpen(first) : first;
    const right = operation.secondEndpoint === 'end' ? reverseOpen(second) : second;
    return [serializeVectorPath([...left, ...(same(point(left.at(-1)!), point(right[0]!)) ? [] : [line(point(right[0]!))]), ...right.slice(1)])];
  }
  if (operation.type !== 'split') unsupported('This path operation is invalid.');
  const index = operation.nodeIndex;
  if (index >= first.length || first[index]!.command === 'Z') unsupported('Select a visible endpoint node, not the close command.');
  if (!contour.closed) {
    if (index === 0 || index === first.length - 1) unsupported('Select an interior node to split an open path.');
    return [serializeVectorPath(first.slice(0, index + 1)), serializeVectorPath([move(point(first[index]!)), ...first.slice(index + 1)])];
  }
  // A cut of a closed ring opens it at the selected point. The former Z edge
  // becomes an explicit line; no Bézier control or arc flag is approximated.
  const edges = first.slice(1, -1);
  edges.push(line(point(first[0]!)));
  return [serializeVectorPath([move(point(first[index]!)), ...edges.slice(index), ...edges.slice(0, index)])];
}

function pointSegmentDistance(p: Point, start: Point, end: Point): number {
  const dx = end.x - start.x, dy = end.y - start.y, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - start.x) * dx + (p.y - start.y) * dy) / length)) : 0;
  return Math.hypot(p.x - start.x - t * dx, p.y - start.y - t * dy);
}
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** The tolerance bounds the subdivision chord error in the original path's
 * coordinate system. Outline/offset topology and dash lengths then use those
 * chords; it is not a promise of an exact Bézier or exact analytic arc length. */
function flatten(segments: VectorPathSegment[], tolerance: number): Polyline[] {
  let count = 0;
  return contours(segments).map(contour => {
    const points: Point[] = [];
    const append = (p: Point) => {
      checkedPoint(p);
      if (points.length && same(points.at(-1)!, p)) return;
      if (++count > VECTOR_PATH_OPERATION_MAX_FLATTENED_POINTS) limit();
      points.push(p);
    };
    function cubic(p0: Point, p1: Point, p2: Point, p3: Point, depth = 0): void {
      if (Math.max(pointSegmentDistance(p1, p0, p3), pointSegmentDistance(p2, p0, p3)) <= tolerance) { append(p3); return; }
      if (depth >= 20) limit('The curve needs too much subdivision at this approximation tolerance.');
      const a = midpoint(p0, p1), b = midpoint(p1, p2), c = midpoint(p2, p3), d = midpoint(a, b), e = midpoint(b, c), f = midpoint(d, e);
      cubic(p0, a, d, f, depth + 1); cubic(f, e, c, p3, depth + 1);
    }
    function quadratic(p0: Point, p1: Point, p2: Point, depth = 0): void {
      if (pointSegmentDistance(p1, p0, p2) <= tolerance) { append(p2); return; }
      if (depth >= 20) limit('The curve needs too much subdivision at this approximation tolerance.');
      const a = midpoint(p0, p1), b = midpoint(p1, p2), c = midpoint(a, b);
      quadratic(p0, a, c, depth + 1); quadratic(c, b, p2, depth + 1);
    }
    let current = point(contour.segments[0]!), hasDrawing = contour.closed;
    append(current);
    for (const segment of contour.segments.slice(1)) {
      if (segment.command === 'Z') break;
      const end = point(segment);
      if (segment.command !== 'A' || !same(current, end)) hasDrawing = true;
      if (segment.command === 'C') cubic(current, { x: segment.x1!, y: segment.y1! }, { x: segment.x2!, y: segment.y2! }, end);
      else if (segment.command === 'Q') quadratic(current, { x: segment.x1!, y: segment.y1! }, end);
      else if (segment.command === 'A') flattenArc(current, segment, tolerance, append);
      else append(end);
      current = end;
    }
    if (contour.closed && points.length > 1 && same(points[0]!, points.at(-1)!)) points.pop();
    return { points: hasDrawing ? points : [], closed: contour.closed };
  });
}
function flattenArc(start: Point, segment: VectorPathSegment, tolerance: number, append: (p: Point) => void): void {
  const end = point(segment);
  if (same(start, end)) return;
  let rx = Math.abs(segment.rx!), ry = Math.abs(segment.ry!);
  if (!rx || !ry) { append(end); return; }
  const phi = segment.rotation! * Math.PI / 180, co = Math.cos(phi), si = Math.sin(phi);
  const dx = (start.x - end.x) / 2, dy = (start.y - end.y) / 2;
  const xp = co * dx + si * dy, yp = -si * dx + co * dy;
  const scale = Math.hypot(xp / rx, yp / ry);
  if (scale > 1) { rx *= scale; ry *= scale; }
  const x = xp / rx, y = yp / ry, square = x * x + y * y;
  const factor = (segment.largeArc === segment.sweep ? -1 : 1) * Math.sqrt(Math.max(0, (1 - square) / square));
  const cxp = factor * rx * y, cyp = -factor * ry * x;
  const center = { x: co * cxp - si * cyp + (start.x + end.x) / 2, y: si * cxp + co * cyp + (start.y + end.y) / 2 };
  const ux = (xp - cxp) / rx, uy = (yp - cyp) / ry, vx = (-xp - cxp) / rx, vy = (-yp - cyp) / ry;
  const theta = Math.atan2(uy, ux);
  let sweep = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  if (segment.sweep === 1 && sweep < 0) sweep += 2 * Math.PI;
  if (segment.sweep === 0 && sweep > 0) sweep -= 2 * Math.PI;
  const steps = arcSteps(Math.max(rx, ry), Math.abs(sweep), tolerance);
  for (let index = 1; index < steps; index++) {
    const angle = theta + sweep * index / steps, u = rx * Math.cos(angle), v = ry * Math.sin(angle);
    append({ x: center.x + co * u - si * v, y: center.y + si * u + co * v });
  }
  append(end);
}
function arcSteps(radius: number, angle: number, tolerance: number): number {
  const step = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tolerance / radius)));
  const count = Math.max(1, Math.ceil(angle / step));
  if (!Number.isFinite(count) || count > VECTOR_PATH_OPERATION_MAX_FLATTENED_POINTS) limit();
  return count;
}

function dashed(line: Polyline, stroke: VectorStrokeGeometry, budget: { count: number }): Polyline[] {
  let pattern = stroke.dashArray;
  if (!pattern.length || pattern.every(value => value === 0)) return [line];
  if (pattern.length % 2) pattern = [...pattern, ...pattern];
  const points = line.closed && line.points.length > 1 ? [...line.points, line.points[0]!] : line.points;
  const lengths = [0];
  for (let index = 1; index < points.length; index++) lengths.push(lengths[index - 1]! + distance(points[index - 1]!, points[index]!));
  const total = lengths.at(-1)!;
  const locate = (value: number): number => {
    let low = 0, high = lengths.length - 1;
    while (low < high) { const mid = Math.floor((low + high + 1) / 2); if (lengths[mid]! <= value) low = mid; else high = mid - 1; }
    return low;
  };
  const at = (value: number): Point => {
    const index = locate(value);
    if (index >= points.length - 1) return points.at(-1)!;
    const t = (value - lengths[index]!) / (lengths[index + 1]! - lengths[index]!);
    return { x: points[index]!.x * (1 - t) + points[index + 1]!.x * t, y: points[index]!.y * (1 - t) + points[index + 1]!.y * t };
  };
  const result: Polyline[] = [];
  const add = (from: number, to: number) => {
    if (++budget.count > VECTOR_PATH_OPERATION_MAX_DASHES) limit('The stroke produces more than 2048 dashes. Increase the dash lengths.');
    const fragment = [at(from)];
    for (let index = locate(from) + 1; index < lengths.length && lengths[index]! < to; index++) fragment.push(points[index]!);
    const last = at(to); if (!same(fragment.at(-1)!, last)) fragment.push(last);
    const tangent = (value: number, ending: boolean): Point => {
      let edge = locate(value);
      if (ending && edge > 0 && lengths[edge] === value) edge--;
      edge = Math.min(edge, points.length - 2);
      const edgeLength = edge < 0 ? 0 : lengths[edge + 1]! - lengths[edge]!;
      return edgeLength > 0 ? { x: (points[edge + 1]!.x - points[edge]!.x) / edgeLength,
        y: (points[edge + 1]!.y - points[edge]!.y) / edgeLength } : { x: 1, y: 0 };
    };
    result.push({ points: fragment, closed: false, direction: tangent(from, false), endDirection: tangent(to, true) });
  };
  const period = pattern.reduce((sum, value) => sum + value, 0);
  const phase = ((stroke.dashOffset % period) + period) % period;
  let index = 0, cumulative = pattern[0]!;
  while (cumulative < phase) cumulative += pattern[++index]!;
  let position = Math.min(cumulative - phase, total), events = 0;
  if (index % 2 === 0) add(0, position);
  // Follow SVG's dash-position boundary rule: a zero-length on dash at the
  // initial phase is painted; a new dash is not started after pathlength.
  while (position < total) {
    if (++events > 4 * VECTOR_PATH_OPERATION_MAX_DASHES + pattern.length) limit('The stroke dash pattern needs too much local processing.');
    index = (index + 1) % pattern.length;
    const next = Math.min(total, position + pattern[index]!);
    if (next === position && pattern[index]! > 0) limit('The stroke dash lengths cannot be represented at this coordinate scale.');
    if (index % 2 === 0) add(position, next);
    position = next;
  }
  // A dash continuing through a closed contour's seam has a join there, not
  // two caps. Keep the true dash endpoints at the opposite ends of this list.
  if (line.closed && result.length && same(result[0]!.points[0]!, points[0]!) && same(result.at(-1)!.points.at(-1)!, points[0]!)) {
    if (result.length === 1) {
      if (result[0]!.points.length > 1) result[0]!.points.pop();
      result[0]!.closed = true;
    } else {
      const last = result.pop()!, first = result.shift()!;
      result.unshift({ points: [...last.points, ...first.points.slice(1)], closed: false });
    }
  }
  return result;
}

function integerPolygon(points: Point[]): Polygon {
  const result: Polygon = [];
  for (const p of points) {
    checkedPoint(p);
    const next = { X: Math.round(p.x * VECTOR_PATH_OPERATION_INTEGER_SCALE), Y: Math.round(p.y * VECTOR_PATH_OPERATION_INTEGER_SCALE) };
    if (!result.length || result.at(-1)!.X !== next.X || result.at(-1)!.Y !== next.Y) result.push(next);
  }
  if (result.length > 1 && result[0]!.X === result.at(-1)!.X && result[0]!.Y === result.at(-1)!.Y) result.pop();
  const noncollinear = (vertices: Point[]) => {
    const first = vertices[0], second = first && vertices.find(p => !same(p, first));
    return !!first && !!second && vertices.some(p => (second.x - first.x) * (p.y - first.y) !== (second.y - first.y) * (p.x - first.x));
  };
  if (noncollinear(points) && !noncollinear(result.map(p => ({ x: p.X, y: p.Y }))))
    limit('A nonzero detail is smaller than the polygon precision of 0.0001 path units. Enlarge the artwork before this operation.');
  return result;
}
function clip(subject: Polygon[], clips: Polygon[] = [], difference = false, evenodd = false): Polygon[] {
  if (!subject.length) return [];
  const engine = new Clipper.Clipper(); engine.StrictlySimple = true;
  engine.AddPaths(subject, Clipper.PolyType.ptSubject, true);
  if (clips.length) engine.AddPaths(clips, Clipper.PolyType.ptClip, true);
  const result: Polygon[] = [];
  const rule = evenodd ? Clipper.PolyFillType.pftEvenOdd : Clipper.PolyFillType.pftNonZero;
  if (!engine.Execute(difference ? Clipper.ClipType.ctDifference : Clipper.ClipType.ctUnion, result, rule, Clipper.PolyFillType.pftNonZero))
    throw new ImageEditingError('render-failed', 'The polygon geometry could not be resolved.');
  if (result.reduce((sum, polygon) => sum + polygon.length, 0) > VECTOR_PATH_OPERATION_MAX_POLYGON_POINTS) limit();
  return result;
}

/** SVG joins are built explicitly. Clipper's jtSquare is not SVG bevel, and
 * its miter-limit fallback is square; using it for strokes would change paint. */
function strokePolygons(lines: Polyline[], stroke: VectorStrokeGeometry, tolerance: number): Polygon[] {
  const polygons: Polygon[] = [], half = stroke.width / 2, dashBudget = { count: 0 };
  let vertices = 0;
  const add = (points: Point[]) => {
    if ((vertices += points.length) > VECTOR_PATH_OPERATION_MAX_POLYGON_POINTS) limit();
    const polygon = integerPolygon(points);
    if (polygon.length < 3) return;
    const area = Clipper.Clipper.Area(polygon);
    if (area === 0) return;
    if (area < 0) polygon.reverse();
    polygons.push(polygon);
  };
  const shifted = (p: Point, n: Point, side: number): Point => ({ x: p.x + half * n.x * side, y: p.y + half * n.y * side });
  const cap = (p: Point, u: Point, starting: boolean) => {
    if (stroke.cap === 'butt') return;
    const n = { x: -u.y, y: u.x };
    if (stroke.cap === 'square') {
      const sign = starting ? -1 : 1, q = { x: p.x + sign * half * u.x, y: p.y + sign * half * u.y };
      add([shifted(p, n, 1), shifted(q, n, 1), shifted(q, n, -1), shifted(p, n, -1)]);
    } else {
      // Only the outward semicircle belongs to a cap. A full disk would add
      // paint inside a very short segment next to a sharp non-round corner.
      const angle = Math.atan2(n.y, n.x) + (starting ? 0 : Math.PI);
      const count = Math.max(2, Math.ceil(arcSteps(half, Math.PI, tolerance) / 2) * 2);
      add(Array.from({ length: count + 1 }, (_, index) => ({ x: p.x + half * Math.cos(angle + Math.PI * index / count),
        y: p.y + half * Math.sin(angle + Math.PI * index / count) })));
    }
  };
  const join = (p: Point, previous: Point, next: Point) => {
    const cross = previous.x * next.y - previous.y * next.x, dot = previous.x * next.x + previous.y * next.y;
    if (Math.abs(cross) < 1e-12 && dot >= 0) return;
    const side = cross >= 0 ? -1 : 1, n1 = { x: -previous.y, y: previous.x }, n2 = { x: -next.y, y: next.x };
    const a = shifted(p, n1, side), b = shifted(p, n2, side);
    if (stroke.join === 'round') {
      const angle = Math.atan2(a.y - p.y, a.x - p.x), sweep = Math.atan2(cross === 0 ? 0 : cross, dot), count = arcSteps(half, Math.abs(sweep), tolerance);
      const arc = [p, a];
      for (let index = 1; index < count; index++) arc.push({ x: p.x + half * Math.cos(angle + sweep * index / count), y: p.y + half * Math.sin(angle + sweep * index / count) });
      add([...arc, b]);
    } else if (stroke.join === 'miter' && 1 + dot > 1e-14) {
      const m = { x: p.x + side * half * (n1.x + n2.x) / (1 + dot), y: p.y + side * half * (n1.y + n2.y) / (1 + dot) };
      add(distance(m, p) <= half * stroke.miterLimit + EPS ? [p, a, m, b] : [p, a, b]);
    } else add([p, a, b]);
  };
  for (const source of lines.filter(line => line.points.length > 0)) for (const fragment of dashed(source, stroke, dashBudget)) {
    const points = fragment.points.filter((p, index, list) => index === 0 || !same(p, list[index - 1]!));
    if (points.length === 1) {
      cap(points[0]!, fragment.direction ?? { x: 1, y: 0 }, true);
      cap(points[0]!, fragment.endDirection ?? fragment.direction ?? { x: 1, y: 0 }, false);
      continue;
    }
    const directions: Point[] = [];
    const edgeCount = fragment.closed ? points.length : points.length - 1;
    for (let index = 0; index < edgeCount; index++) {
      const a = points[index]!, b = points[(index + 1) % points.length]!, length = distance(a, b);
      const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }, normal = { x: -u.y, y: u.x };
      directions.push(u); add([shifted(a, normal, 1), shifted(b, normal, 1), shifted(b, normal, -1), shifted(a, normal, -1)]);
    }
    for (let index = fragment.closed ? 0 : 1; index < (fragment.closed ? points.length : points.length - 1); index++)
      join(points[index]!, directions[(index + directions.length - 1) % directions.length]!, directions[index]!);
    if (!fragment.closed) {
      cap(points[0]!, directions[0]!, true);
      cap(points.at(-1)!, directions.at(-1)!, false);
    }
  }
  return clip(polygons);
}
function pathForPolygons(polygons: Polygon[]): string {
  const segments: VectorPathSegment[] = [];
  for (const polygon of polygons) {
    if (segments.length + polygon.length + 1 > VECTOR_PATH_OPERATION_MAX_OUTPUT_SEGMENTS) limit();
    for (const [index, p] of polygon.entries()) segments.push({ command: index === 0 ? 'M' : 'L', x: p.X / VECTOR_PATH_OPERATION_INTEGER_SCALE, y: p.Y / VECTOR_PATH_OPERATION_INTEGER_SCALE });
    segments.push({ command: 'Z' });
  }
  return serializeVectorPath(segments);
}

export function buildVectorPathOperation(request: VectorPathOperationRequest): VectorPathOperationResult {
  validateVectorPathOperationRequest(request);
  const operation = request.operation, paths = request.paths.map(path => transformed(readVectorPath(path.d), path.matrix));
  let result: VectorPathOperationResult;
  if (operation.type === 'offset' || operation.type === 'stroke-to-path') {
    const polylines = flatten(paths[0]!, operation.tolerance);
    let polygons: Polygon[];
    if (operation.type === 'stroke-to-path') polygons = strokePolygons(polylines, request.paths[0]!.stroke!, operation.tolerance);
    else {
      if (polylines.some(path => !path.closed)) unsupported('Offset and inset require every contour to be closed.');
      const filled = clip(polylines.map(path => integerPolygon(path.points)), [], false, request.paths[0]!.fillRule === 'evenodd');
      const boundaries = filled.map(polygon => ({ points: polygon.map(p => ({ x: p.X / VECTOR_PATH_OPERATION_INTEGER_SCALE, y: p.Y / VECTOR_PATH_OPERATION_INTEGER_SCALE })), closed: true }));
      const band = strokePolygons(boundaries, { width: Math.abs(operation.distance) * 2, cap: 'butt', join: operation.join,
        miterLimit: operation.miterLimit, dashArray: [], dashOffset: 0 }, operation.tolerance);
      polygons = operation.distance > 0 ? clip([...filled, ...band]) : clip(filled, band, true);
    }
    result = { operation: operation.type, paths: [pathForPolygons(polygons)], approximate: true, tolerance: operation.tolerance };
  } else result = { operation: operation.type, paths: exactOperation(request, paths), approximate: false };
  if (!decodeVectorPathOperationReply({ kind: request.kind, status: 'completed', ...result }, request)) limit();
  return result;
}
