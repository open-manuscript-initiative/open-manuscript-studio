import { ImageEditingError } from '../model/imageEditing';
import {
  normalizeRasterVectorizationOptions, validateRasterVectorizationRequest,
  RASTER_VECTORIZATION_MAX_NODES, RASTER_VECTORIZATION_MAX_PATHS, RASTER_VECTORIZATION_MAX_SVG_BYTES,
  type RasterVectorizationOptions, type RasterVectorizationRequest, type RasterVectorizationResult,
} from './rasterVectorizationProtocol';

interface Point { x: number; y: number }
type Color = [number, number, number, number];
interface Bucket { key: number; count: number; color: Color; position: Color }
interface Box { buckets: Bucket[]; count: number; axis: number; span: number }
interface Budget { edges: number; contours: number; comparisons: number; nodes: number }

const MAX_BOUNDARY_EDGES = 500_000;
const MAX_CONTOURS = 4096;
const MAX_SIMPLIFICATION_COMPARISONS = 8_000_000;
const HISTOGRAM_SIZE = 65_536;

function complexity(): never {
  throw new ImageEditingError('output-limit', 'This image produces too many vector shapes or nodes. Use fewer colors, increase noise removal, or trace a smaller image.');
}

/** Transparent pixels never contribute their invisible RGB to the palette.
 * Monochrome deliberately removes the light background instead of painting it white. */
function visible(data: Uint8ClampedArray, offset: number, options: RasterVectorizationOptions): boolean {
  return data[offset + 3]! > options.alphaThreshold && (options.mode === 'color' ||
    data[offset]! * 0.2126 + data[offset + 1]! * 0.7152 + data[offset + 2]! * 0.0722 <= options.threshold);
}

function histogramKey(data: Uint8ClampedArray, offset: number, monochrome: boolean): number {
  // Reserve the last opacity bucket for fully opaque pixels. A flat opaque
  // logo must not become translucent just because its edge has alpha 250.
  const alpha = data[offset + 3]!;
  const opacity = alpha === 255 ? 15 : Math.min(14, Math.floor(alpha / 18));
  return monochrome ? opacity : ((data[offset]! >> 4) << 12) | ((data[offset + 1]! >> 4) << 8) | ((data[offset + 2]! >> 4) << 4) | opacity;
}

function position(color: Color): Color {
  const alpha = color[3] / 255;
  return [color[0] * alpha, color[1] * alpha, color[2] * alpha, color[3] * 1.5];
}

function describe(buckets: Bucket[]): Box {
  const minimum = [Infinity, Infinity, Infinity, Infinity], maximum = [-Infinity, -Infinity, -Infinity, -Infinity];
  let count = 0;
  for (const bucket of buckets) {
    count += bucket.count;
    for (let axis = 0; axis < 4; axis++) {
      minimum[axis] = Math.min(minimum[axis]!, bucket.position[axis]!);
      maximum[axis] = Math.max(maximum[axis]!, bucket.position[axis]!);
    }
  }
  let axis = 0;
  for (let candidate = 1; candidate < 4; candidate++)
    if (maximum[candidate]! - minimum[candidate]! > maximum[axis]! - minimum[axis]!) axis = candidate;
  return { buckets, count, axis, span: maximum[axis]! - minimum[axis]! };
}

/** Bounded weighted median cut, followed by deterministic nearest-color mapping.
 * Histogram and palette distances include premultiplied color and opacity. */
function quantize(request: RasterVectorizationRequest, options: RasterVectorizationOptions): { labels: Int16Array; palette: Color[] } {
  const counts = new Uint32Array(HISTOGRAM_SIZE);
  const sums = Array.from({ length: 4 }, () => new Uint32Array(HISTOGRAM_SIZE));
  const monochrome = options.mode === 'monochrome';
  for (let offset = 0; offset < request.rgba.length; offset += 4) {
    if (!visible(request.rgba, offset, options)) continue;
    const key = histogramKey(request.rgba, offset, monochrome);
    counts[key]++;
    if (!monochrome) for (let channel = 0; channel < 3; channel++) sums[channel]![key] += request.rgba[offset + channel]!;
    sums[3]![key] += request.rgba[offset + 3]!;
  }
  const buckets: Bucket[] = [];
  for (let key = 0; key < counts.length; key++) {
    const count = counts[key]!;
    if (!count) continue;
    const color = sums.map(sum => sum[key]! / count) as Color;
    buckets.push({ key, count, color, position: position(color) });
  }
  const labels = new Int16Array(request.width * request.height).fill(-1);
  if (!buckets.length) return { labels, palette: [] };
  const boxes = [describe(buckets)];
  while (boxes.length < options.colors) {
    let best = -1, score = 0;
    for (let index = 0; index < boxes.length; index++) {
      const box = boxes[index]!, candidate = box.span * box.span * box.count;
      if (box.buckets.length > 1 && candidate > score) { best = index; score = candidate; }
    }
    if (best < 0) break;
    const box = boxes[best]!;
    box.buckets.sort((a, b) => a.position[box.axis]! - b.position[box.axis]! || a.key - b.key);
    let weight = 0, split = 0;
    while (split < box.buckets.length - 1 && weight < box.count / 2) weight += box.buckets[split++]!.count;
    split = Math.max(1, split);
    boxes.splice(best, 1, describe(box.buckets.slice(0, split)), describe(box.buckets.slice(split)));
  }
  const palette = boxes.map(box => {
    const total = [0, 0, 0, 0];
    for (const bucket of box.buckets) for (let channel = 0; channel < 4; channel++) total[channel]! += bucket.color[channel]! * bucket.count;
    return total.map(value => Math.round(value / box.count)) as Color;
  });
  const positions = palette.map(position);
  const mapped = new Int16Array(HISTOGRAM_SIZE).fill(-1);
  for (const bucket of buckets) {
    let best = 0, distance = Infinity;
    for (let index = 0; index < palette.length; index++) {
      const candidate = positions[index]!;
      let difference = 0;
      for (let channel = 0; channel < 4; channel++) difference += (candidate[channel]! - bucket.position[channel]!) ** 2;
      if (difference < distance) { best = index; distance = difference; }
    }
    mapped[bucket.key] = best;
  }
  for (let index = 0; index < labels.length; index++) {
    const offset = index * 4;
    if (visible(request.rgba, offset, options)) labels[index] = mapped[histogramKey(request.rgba, offset, monochrome)]!;
  }
  return { labels, palette };
}

function area(points: Point[]): number {
  let twice = 0;
  for (let index = 0; index < points.length; index++) {
    const a = points[index]!, b = points[(index + 1) % points.length]!;
    twice += a.x * b.y - b.x * a.y;
  }
  return twice / 2;
}

function squaredDistance(point: Point, a: Point, b: Point): number {
  const x = b.x - a.x, y = b.y - a.y;
  const length = x * x + y * y;
  const fraction = length ? Math.max(0, Math.min(1, ((point.x - a.x) * x + (point.y - a.y) * y) / length)) : 0;
  return (point.x - a.x - x * fraction) ** 2 + (point.y - a.y - y * fraction) ** 2;
}

function simplifyOpen(points: Point[], tolerance: number, budget: Budget): Point[] {
  const keep = new Uint8Array(points.length);
  keep[0] = 1; keep[points.length - 1] = 1;
  const pending: [number, number][] = [[0, points.length - 1]];
  while (pending.length) {
    const [start, end] = pending.pop()!;
    let furthest = -1, distance = tolerance * tolerance;
    for (let index = start + 1; index < end; index++) {
      if (++budget.comparisons > MAX_SIMPLIFICATION_COMPARISONS) complexity();
      const candidate = squaredDistance(points[index]!, points[start]!, points[end]!);
      if (candidate > distance) { furthest = index; distance = candidate; }
    }
    if (furthest >= 0) { keep[furthest] = 1; pending.push([start, furthest], [furthest, end]); }
  }
  return points.filter((_, index) => keep[index]);
}

function simplifyClosed(points: Point[], smoothing: number, budget: Budget): Point[] {
  if (!smoothing || points.length <= 4) return points;
  // Split the ring at a distant vertex before RDP. Applying open-polyline RDP
  // to a coincident start/end would collapse small holes and closed contours.
  let opposite = 1, distance = 0;
  for (let index = 1; index < points.length; index++) {
    const candidate = (points[index]!.x - points[0]!.x) ** 2 + (points[index]!.y - points[0]!.y) ** 2;
    if (candidate > distance) { opposite = index; distance = candidate; }
  }
  const tolerance = smoothing / 2;
  const first = simplifyOpen(points.slice(0, opposite + 1), tolerance, budget);
  const second = simplifyOpen([...points.slice(opposite), points[0]!], tolerance, budget);
  const simplified = [...first.slice(0, -1), ...second.slice(0, -1)];
  const originalArea = area(points), newArea = area(simplified);
  // A small counter or a one-pixel limb must never disappear into a degenerate
  // path. Retain its exact boundary when simplification changes winding/area.
  return simplified.length < 3 || newArea * originalArea <= 0 || Math.abs(newArea) < Math.abs(originalArea) / 2
    ? points : simplified;
}

function coordinate(value: number): string { return String(Number(value.toFixed(6))); }

function contourPath(points: Point[], options: RasterVectorizationOptions, scaleX: number, scaleY: number, origin: Point, budget: Budget): string {
  const simplified = simplifyClosed(points, options.smoothing, budget);
  const corners = simplified.map((point, index) => {
    const previous = simplified[(index + simplified.length - 1) % simplified.length]!;
    const next = simplified[(index + 1) % simplified.length]!;
    const before = Math.hypot(point.x - previous.x, point.y - previous.y), after = Math.hypot(next.x - point.x, next.y - point.y);
    const cosine = ((point.x - previous.x) * (next.x - point.x) + (point.y - previous.y) * (next.y - point.y)) / (before * after);
    // Keep real rectangle/triangle corners and strong corners on long lines.
    // Tiny staircase joins are rounded by at most 0.49 working pixels, so a
    // narrow counter is not closed by the rounding stage.
    const sharp = simplified.length <= 4 || (cosine <= 0.3 && Math.max(before, after) >= 3);
    const radius = sharp || cosine >= 0.995 ? 0 : Math.min(0.49, options.smoothing * 0.35, before / 4, after / 4);
    return { point, rounded: radius > 0,
      entry: { x: point.x + (previous.x - point.x) * radius / before, y: point.y + (previous.y - point.y) * radius / before },
      exit: { x: point.x + (next.x - point.x) * radius / after, y: point.y + (next.y - point.y) * radius / after } };
  });
  const pair = (point: Point) => `${coordinate(origin.x + point.x * scaleX)} ${coordinate(origin.y + point.y * scaleY)}`;
  const commands = [`M${pair(corners[0]!.entry)}`];
  let nodes = 2; // The initial M and the closing Z.
  for (let index = 0; index < corners.length; index++) {
    const corner = corners[index]!;
    if (index) { commands.push(`L${pair(corner.entry)}`); nodes++; }
    if (corner.rounded) { commands.push(`Q${pair(corner.point)} ${pair(corner.exit)}`); nodes++; }
  }
  budget.nodes += nodes;
  if (budget.nodes > RASTER_VECTORIZATION_MAX_NODES) complexity();
  commands.push('Z');
  return commands.join(' ');
}

/** Follow directed cell edges with the filled region on the right. Choosing
 * right turns first separates diagonal contacts and preserves inner contours.
 * A component becomes one path whose even-odd subpaths retain all its holes. */
function contours(edges: number[], mask: Uint8Array, stride: number, budget: Budget): Point[][] {
  const result: Point[][] = [];
  const steps = [1, stride, -1, -stride];
  for (const edge of edges) {
    const start = Math.floor(edge / 4), initialDirection = edge % 4;
    if (!(mask[start]! & (1 << initialDirection))) continue;
    if (++budget.contours > MAX_CONTOURS) complexity();
    const points: Point[] = [{ x: start % stride, y: Math.floor(start / stride) }];
    let vertex = start, direction = initialDirection, traversed = 0;
    while (true) {
      if (++traversed > edges.length || !(mask[vertex]! & (1 << direction)))
        throw new ImageEditingError('render-failed', 'A vector boundary could not be closed. The original image has been retained.');
      mask[vertex] &= ~(1 << direction);
      vertex += steps[direction]!;
      if (vertex === start) break;
      const available = mask[vertex]!;
      const next = [(direction + 1) % 4, direction, (direction + 3) % 4, (direction + 2) % 4].find(candidate => available & (1 << candidate));
      if (next === undefined)
        throw new ImageEditingError('render-failed', 'A vector boundary is incomplete. The original image has been retained.');
      if (next !== direction) points.push({ x: vertex % stride, y: Math.floor(vertex / stride) });
      direction = next;
    }
    // The chosen starting edge may be in the middle of a straight hole edge.
    if (direction === initialDirection) points.shift();
    if (points.length < 3 || !area(points))
      throw new ImageEditingError('render-failed', 'A vector boundary is degenerate. The original image has been retained.');
    result.push(points);
  }
  return result;
}

/** Pure, deterministic raster tracing. No DOM, canvas, embedded bitmap, network,
 * font interpretation, or executable SVG content is used by this kernel. */
export function buildRasterVectorization(request: RasterVectorizationRequest): RasterVectorizationResult {
  validateRasterVectorizationRequest(request);
  const options = normalizeRasterVectorizationOptions(request.options);
  const { labels, palette } = quantize(request, options);
  const { width, height, sourceWidth, sourceHeight } = request;
  const region = request.region ?? { x: 0, y: 0, width: sourceWidth, height: sourceHeight };
  const visited = new Uint8Array(labels.length), queue = new Int32Array(labels.length);
  const stride = width + 1, mask = new Uint8Array(stride * (height + 1));
  const budget: Budget = { edges: 0, contours: 0, comparisons: 0, nodes: 0 };
  const paths: string[] = [], colors = new Set<number>();
  let omittedPixels = 0, svgBytes = 0;
  for (let seed = 0; seed < labels.length; seed++) {
    const label = labels[seed]!;
    if (label < 0 || visited[seed]) continue;
    let head = 0, tail = 1;
    queue[0] = seed; visited[seed] = 1;
    const add = (index: number) => {
      if (labels[index] === label && !visited[index]) { visited[index] = 1; queue[tail++] = index; }
    };
    while (head < tail) {
      const index = queue[head++]!, x = index % width;
      if (x) add(index - 1);
      if (x + 1 < width) add(index + 1);
      if (index >= width) add(index - width);
      if (index + width < labels.length) add(index + width);
    }
    if (tail < options.minArea) { omittedPixels += tail; continue; }
    if (paths.length >= RASTER_VECTORIZATION_MAX_PATHS) complexity();
    const edges: number[] = [];
    const edge = (vertex: number, direction: number) => {
      if (++budget.edges > MAX_BOUNDARY_EDGES) complexity();
      mask[vertex] |= 1 << direction;
      edges.push(vertex * 4 + direction);
    };
    for (let index = 0; index < tail; index++) {
      const pixel = queue[index]!, x = pixel % width, y = Math.floor(pixel / width), vertex = y * stride + x;
      if (!y || labels[pixel - width] !== label) edge(vertex, 0);
      if (x + 1 === width || labels[pixel + 1] !== label) edge(vertex + 1, 1);
      if (y + 1 === height || labels[pixel + width] !== label) edge(vertex + stride + 1, 2);
      if (!x || labels[pixel - 1] !== label) edge(vertex + stride, 3);
    }
    const d = contours(edges, mask, stride, budget).map(contour => contourPath(contour, options,
      region.width / width, region.height / height, region, budget)).join(' ');
    const color = palette[label]!, fill = color.slice(0, 3).map(channel => channel.toString(16).padStart(2, '0')).join('');
    const path = `<path id="trace-${paths.length + 1}" fill="#${fill}" fill-opacity="${coordinate(color[3] / 255)}" fill-rule="evenodd" d="${d}"/>`;
    svgBytes += path.length;
    if (svgBytes > RASTER_VECTORIZATION_MAX_SVG_BYTES - 256) complexity();
    paths.push(path); colors.add(label);
  }
  if (!paths.length)
    throw new ImageEditingError('unsupported-source', 'No visible shapes remain. Lower the transparency or noise threshold, or change the monochrome threshold.');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sourceWidth}" height="${sourceHeight}" viewBox="0 0 ${sourceWidth} ${sourceHeight}">${paths.join('')}</svg>`;
  return { svg, width: sourceWidth, height: sourceHeight, pathCount: paths.length,
    nodeCount: budget.nodes, colorCount: colors.size, omittedPixels };
}
