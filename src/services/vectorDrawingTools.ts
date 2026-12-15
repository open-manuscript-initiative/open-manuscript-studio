import { equalSpacing, type GapGuide } from './vectorArrangement';
import { ImageEditingError } from '../model/imageEditing';
import { transformVectorPoint, type VectorBounds, type VectorElementInfo, type VectorPathSegment } from './vectorDocumentEditing';

export interface VectorPoint { x: number; y: number }
export interface VectorPenAnchor extends VectorPoint { incoming?: VectorPoint; outgoing?: VectorPoint }
export interface VectorGuide { id: string; axis: 'x' | 'y'; position: number }
export type VectorSnapKind = 'grid' | 'guide' | 'edge' | 'centre' | 'node';
export interface VectorSnapLine { position: number; kind: VectorSnapKind; targetId?: string }
export interface VectorSnapNode extends VectorPoint { targetId?: string }
export interface VectorSnapTargets { boxes?: VectorBounds[]; x: VectorSnapLine[]; y: VectorSnapLine[]; nodes: VectorSnapNode[] }
export type VectorSnapIndicator =
  | GapGuide
  | { kind: Exclude<VectorSnapKind, 'node'>; axis: 'x' | 'y'; position: number; targetId?: string }
  | { kind: 'node'; point: VectorPoint; targetId?: string };
export interface VectorSnapContext {
  enabled: boolean;
  /** Tolerance is expressed in CSS pixels, independent of the SVG viewBox. */
  tolerancePx: number;
  /** Length of a viewBox unit on each screen axis, including current zoom. */
  scaleX: number;
  scaleY: number;
  bypass?: boolean;
  grid?: { spacing: number; spacingY?: number; origin: VectorPoint };
  guides?: readonly VectorGuide[];
  targets?: VectorSnapTargets;
}
export interface VectorSnappedPoint { point: VectorPoint; indicators: VectorSnapIndicator[] }
export type VectorResizeCorner = 'nw' | 'ne' | 'sw' | 'se';
const MAX_DRAWING_POINTS = 4000;
const MAX_COORDINATE = 1_000_000;
const priority: Record<VectorSnapKind, number> = { guide: 0, node: 1, edge: 2, centre: 3, grid: 4 };

function finite(value: number, label = 'Drawing coordinate'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > MAX_COORDINATE)
    throw new ImageEditingError('invalid-source', `${label} must be finite and bounded.`);
  return Object.is(value, -0) ? 0 : value;
}
function point(value: VectorPoint): VectorPoint {
  if (!value || typeof value !== 'object') throw new ImageEditingError('invalid-source', 'The drawing point is invalid.');
  return { x: finite(value.x), y: finite(value.y) };
}
function validBounds(bounds: VectorBounds): void {
  point(bounds); finite(bounds.width); finite(bounds.height);
  if (bounds.width < 0 || bounds.height < 0) throw new ImageEditingError('invalid-source', 'Drawing bounds cannot have a negative extent.');
}

/** A pen drag supplies a tangent. Opposite handles are mirrored around its
 * anchor, so consecutive cubic segments meet smoothly without fitting pixels. */
export function vectorPenAnchor(anchor: VectorPoint, handle?: VectorPoint, constrain = false): VectorPenAnchor {
  const result = point(anchor);
  if (!handle) return result;
  let endpoint = point(handle);
  if (constrain) {
    const dx = endpoint.x - result.x, dy = endpoint.y - result.y, distance = Math.hypot(dx, dy);
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4;
    endpoint = point({ x: result.x + Math.cos(angle) * distance, y: result.y + Math.sin(angle) * distance });
  }
  if (endpoint.x === result.x && endpoint.y === result.y) return result;
  return { ...result, outgoing: endpoint, incoming: point({ x: 2 * result.x - endpoint.x, y: 2 * result.y - endpoint.y }) };
}

export function adjustVectorPenHandle(anchor: VectorPenAnchor, side: 'incoming' | 'outgoing',
  handle: VectorPoint | undefined, constrain: boolean, independent: boolean): VectorPenAnchor {
  const moved = vectorPenAnchor(anchor, handle, constrain);
  const opposite = side === 'incoming' ? 'outgoing' : 'incoming';
  const other = independent ? anchor[opposite] : moved.incoming;
  const result: VectorPenAnchor = point(anchor);
  if (moved.outgoing) result[side] = moved.outgoing;
  if (other) result[opposite] = point(other);
  return result;
}

/** Clicks make corners; dragged handles make real cubic Bézier segments. The
 * closing segment uses both endpoint tangents before adding the SVG Z command. */
export function buildVectorPenPath(anchors: readonly VectorPenAnchor[], close = false): VectorPathSegment[] {
  if (!Array.isArray(anchors) || anchors.length > MAX_DRAWING_POINTS)
    throw new ImageEditingError('source-limit', 'Draw at most 4000 points in one path.');
  if (!anchors.length) return [];
  const checked = anchors.map(anchor => ({ ...point(anchor),
    ...(anchor.incoming ? { incoming: point(anchor.incoming) } : {}),
    ...(anchor.outgoing ? { outgoing: point(anchor.outgoing) } : {}) }));
  const first = checked[0]!;
  const segments: VectorPathSegment[] = [{ command: 'M', x: first.x, y: first.y }];
  const connect = (a: VectorPenAnchor, b: VectorPenAnchor) => {
    if (a.outgoing || b.incoming) segments.push({ command: 'C', x1: a.outgoing?.x ?? a.x, y1: a.outgoing?.y ?? a.y,
      x2: b.incoming?.x ?? b.x, y2: b.incoming?.y ?? b.y, x: b.x, y: b.y });
    else segments.push({ command: 'L', x: b.x, y: b.y });
  };
  for (let index = 1; index < checked.length; index++) connect(checked[index - 1]!, checked[index]!);
  if (close) {
    if (checked.length < 2) throw new ImageEditingError('invalid-source', 'A closed path needs at least two anchors.');
    const last = checked.at(-1)!;
    if (last.outgoing || first.incoming) connect(last, first);
    segments.push({ command: 'Z' });
  }
  return segments;
}

/** Moving an object must not snap back to its own children or to an ancestor's
 * old bounds. Node edits may still snap to other nodes within their own path. */
export function collectVectorSnapTargets(elements: readonly VectorElementInfo[], options: {
  excludeIds?: readonly string[];
  bounds?: boolean;
  spacing?: boolean;
  nodes?: boolean;
  editingNode?: { id: string; index: number; indices?: readonly number[] };
} = {}): VectorSnapTargets {
  const byId = new Map(elements.map(element => [element.id, element]));
  const excluded = new Set(options.excludeIds ?? []), ancestors = new Set<string>();
  if (options.editingNode) excluded.add(options.editingNode.id);
  for (const id of excluded) {
    let parent = byId.get(id)?.parentId;
    while (parent && !ancestors.has(parent)) { ancestors.add(parent); parent = byId.get(parent)?.parentId; }
  }
  const excludedByParent = (element: VectorElementInfo) => {
    let parent: string | undefined = element.id;
    const visited = new Set<string>();
    while (parent && !visited.has(parent)) {
      if (excluded.has(parent)) return true;
      visited.add(parent); parent = byId.get(parent)?.parentId;
    }
    return false;
  };
  const targets: VectorSnapTargets = { x: [], y: [], nodes: [] };
  for (const element of elements) {
    if (element.hidden || element.locked || ancestors.has(element.id)) continue;
    const omitted = excludedByParent(element);
    if (options.spacing && !omitted && !element.isLayer && element.bounds.width > 0 && element.bounds.height > 0)
      (targets.boxes ??= []).push(element.bounds);
    if (options.bounds !== false && !omitted && !element.isLayer) {
      const bounds = element.bounds;
      for (const axis of ['x', 'y'] as const) {
        const extent = axis === 'x' ? bounds.width : bounds.height;
        targets[axis].push({ position: bounds[axis], kind: 'edge', targetId: element.id },
          { position: bounds[axis] + extent / 2, kind: 'centre', targetId: element.id },
          { position: bounds[axis] + extent, kind: 'edge', targetId: element.id });
      }
    }
    if (options.nodes === false || (omitted && options.editingNode?.id !== element.id)) continue;
    // Exclude the whole moving group, including coincident closing anchors.
    const moving = new Set<string>();
    if (options.editingNode?.id === element.id) {
      for (const index of [options.editingNode.index, ...(options.editingNode.indices ?? [])]) {
        const s = element.path?.[index];
        if (s) moving.add(s.x + ',' + s.y);
      }
    }
    element.path?.forEach(segment => {
      if (segment.x === undefined || segment.y === undefined || moving.has(segment.x + ',' + segment.y)) return;
      const transformed = transformVectorPoint(element.matrix, segment.x, segment.y);
      targets.nodes.push({ ...transformed, targetId: element.id });
    });
  }
  return targets;
}

function validateContext(context: VectorSnapContext): void {
  if (!context || !Number.isFinite(context.tolerancePx) || context.tolerancePx < 0 || context.tolerancePx > 64 ||
      ![context.scaleX, context.scaleY].every(value => Number.isFinite(value) && value > 0))
    throw new ImageEditingError('invalid-recipe', 'Snapping requires a finite screen scale and a tolerance from 0 to 64 pixels.');
  if (context.grid) {
    for (const step of [context.grid.spacing, context.grid.spacingY ?? context.grid.spacing]) {
      if (!Number.isFinite(step) || step <= 0 || step > MAX_COORDINATE)
        throw new ImageEditingError('invalid-recipe', 'The drawing grid spacing is invalid.');
    }
    point(context.grid.origin);
  }
}
interface Match { delta: number; score: number; target: VectorSnapLine }
function better(candidate: Match, current: Match | undefined): boolean {
  return !current || candidate.score < current.score - 1e-8 ||
    (Math.abs(candidate.score - current.score) <= 1e-8 && priority[candidate.target.kind] < priority[current.target.kind]);
}
function matchAxis(values: readonly number[], axis: 'x' | 'y', context: VectorSnapContext): Match | undefined {
  let match: Match | undefined;
  const scale = axis === 'x' ? context.scaleX : context.scaleY;
  const consider = (value: number, target: VectorSnapLine) => {
    if (!Number.isFinite(target.position)) return;
    const delta = target.position - value, score = Math.abs(delta) * scale;
    const candidate = { delta, score, target };
    if (score <= context.tolerancePx && better(candidate, match)) match = candidate;
  };
  for (const value of values) {
    for (const target of context.targets?.[axis] ?? []) consider(value, target);
    for (const guide of context.guides ?? []) if (guide.axis === axis) consider(value, { position: guide.position, kind: 'guide', targetId: guide.id });
    if (context.grid) {
      const { origin } = context.grid;
      const spacing = axis === 'y' ? context.grid.spacingY ?? context.grid.spacing : context.grid.spacing;
      consider(value, { position: origin[axis] + Math.round((value - origin[axis]) / spacing) * spacing, kind: 'grid' });
    }
  }
  return match;
}
function lineIndicator(axis: 'x' | 'y', match: Match): VectorSnapIndicator {
  return { axis, position: match.target.position, kind: match.target.kind as Exclude<VectorSnapKind, 'node'>, targetId: match.target.targetId };
}

function snapAnchors(anchors: readonly VectorPoint[], context: VectorSnapContext): { delta: VectorPoint; indicators: VectorSnapIndicator[] } {
  validateContext(context);
  if (!context.enabled || context.bypass) return { delta: { x: 0, y: 0 }, indicators: [] };
  const x = matchAxis([...new Set(anchors.map(anchor => anchor.x))], 'x', context);
  const y = matchAxis([...new Set(anchors.map(anchor => anchor.y))], 'y', context);
  let bestNode: { point: VectorSnapNode; delta: VectorPoint; score: number } | undefined;
  for (const anchor of anchors) for (const node of context.targets?.nodes ?? []) {
    const dx = node.x - anchor.x, dy = node.y - anchor.y;
    const score = Math.hypot(dx * context.scaleX, dy * context.scaleY);
    if (score <= context.tolerancePx && (!bestNode || score < bestNode.score)) bestNode = { point: node, delta: { x: dx, y: dy }, score };
  }
  // Node magnets snap to one real 2-D point, never to the unrelated x and y
  // coordinates of two distant nodes. Equidistant explicit guides win.
  const lineScore = Math.hypot(x?.score ?? context.tolerancePx, y?.score ?? context.tolerancePx);
  if (bestNode && (bestNode.score < lineScore - 1e-8 ||
      (Math.abs(bestNode.score - lineScore) <= 1e-8 && x?.target.kind !== 'guide' && y?.target.kind !== 'guide'))) {
    return { delta: bestNode.delta, indicators: [{ kind: 'node', point: point(bestNode.point), targetId: bestNode.point.targetId }] };
  }
  return { delta: { x: x?.delta ?? 0, y: y?.delta ?? 0 },
    indicators: [...(x ? [lineIndicator('x', x)] : []), ...(y ? [lineIndicator('y', y)] : [])] };
}

export function snapVectorPoint(value: VectorPoint, context: VectorSnapContext): VectorSnappedPoint {
  const source = point(value), snapped = snapAnchors([source], context);
  return { point: point({ x: source.x + snapped.delta.x, y: source.y + snapped.delta.y }), indicators: snapped.indicators };
}

/** All selected objects receive one rigid translation. Snapping any of the
 * selection's edges/centres must not distort its internal arrangement. */
export function snapVectorTranslation(bounds: VectorBounds, delta: VectorPoint, context: VectorSnapContext): { delta: VectorPoint; indicators: VectorSnapIndicator[] } {
  validBounds(bounds); point(delta);
  const anchors = [0, 0.5, 1].flatMap(x => [0, 0.5, 1].map(y => ({
    x: bounds.x + delta.x + bounds.width * x, y: bounds.y + delta.y + bounds.height * y,
  })));
  const snapped = snapAnchors(anchors, context);
  const boxes = context.targets?.boxes;
  if (boxes && context.enabled && !context.bypass && !snapped.indicators.some(item => item.kind === 'node')) {
    const moved = { ...bounds, x: bounds.x + delta.x, y: bounds.y + delta.y };
    for (const axis of ['x', 'y'] as const) {
      const current = snapped.indicators.find(item => item.kind !== 'node' && item.axis === axis);
      const tolerance = context.tolerancePx / (axis === 'x' ? context.scaleX : context.scaleY);
      const match = equalSpacing(moved, boxes, axis, tolerance);
      if (!match || (current && (Math.abs(snapped.delta[axis]) < Math.abs(match.correction) - 1e-8 ||
        (current.kind === 'guide' && Math.abs(snapped.delta[axis]) <= Math.abs(match.correction) + 1e-8)))) continue;
      snapped.delta[axis] = match.correction;
      if (current) snapped.indicators.splice(snapped.indicators.indexOf(current), 1);
      snapped.indicators.push(match.guide);
    }
  }
  return { delta: point({ x: delta.x + snapped.delta.x, y: delta.y + snapped.delta.y }), indicators: snapped.indicators };
}

export function vectorBoundsFromPoints(a: VectorPoint, b: VectorPoint): VectorBounds {
  point(a); point(b);
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

export function vectorMarqueeSelection(elements: readonly VectorElementInfo[], region?: VectorBounds): string[] {
  if (region) validBounds(region);
  const candidates = elements.filter(element => !element.hidden && !element.locked && !element.isLayer &&
    (!region || (element.bounds.x >= region.x && element.bounds.y >= region.y &&
    element.bounds.x + element.bounds.width <= region.x + region.width &&
    element.bounds.y + element.bounds.height <= region.y + region.height)));
  const byId = new Map(elements.map(element => [element.id, element]));
  const protectedParents = new Set<string>();
  for (const element of elements) {
    if (!element.locked && !element.hidden) continue;
    let parent = element.parentId;
    while (parent && !protectedParents.has(parent)) { protectedParents.add(parent); parent = byId.get(parent)?.parentId; }
  }
  const ids = new Set(candidates.filter(element => !protectedParents.has(element.id)).map(element => element.id));
  const roots = candidates.filter(element => {
    if (!ids.has(element.id)) return false;
    let parent = element.parentId;
    while (parent) { if (ids.has(parent)) return false; parent = byId.get(parent)?.parentId; }
    return true;
  }).map(element => element.id);
  if (roots.length > 1024) throw new ImageEditingError('source-limit', 'Select at most 1024 vector objects at once.');
  return roots;
}

/** A sparse display grid remains bounded even for a million-unit viewBox.
 * Snap calculations still use the chosen spacing between every logical line. */
export function vectorGridLines(bounds: VectorBounds, spacing: number): { x: number[]; y: number[] } {
  validBounds(bounds);
  if (!Number.isFinite(spacing) || spacing <= 0 || spacing > MAX_COORDINATE)
    throw new ImageEditingError('invalid-recipe', 'The drawing grid spacing is invalid.');
  const step = spacing * Math.max(1, Math.ceil(Math.max(bounds.width, bounds.height) / spacing / 100));
  return { x: Array.from({ length: Math.min(101, Math.floor(bounds.width / step) + 1) }, (_, index) => bounds.x + index * step),
    y: Array.from({ length: Math.min(101, Math.floor(bounds.height / step) + 1) }, (_, index) => bounds.y + index * step) };
}

export function vectorResizeTransform(bounds: VectorBounds, corner: VectorResizeCorner, target: VectorPoint, preserveAspect = false): {
  scaleX: number; scaleY: number; centerX: number; centerY: number;
} {
  validBounds(bounds); point(target);
  if (!['nw', 'ne', 'sw', 'se'].includes(corner) || bounds.width <= 0 || bounds.height <= 0)
    throw new ImageEditingError('invalid-source', 'A resize handle needs nonempty selection bounds.');
  const east = corner.endsWith('e'), south = corner.startsWith('s');
  const centerX = bounds.x + (east ? 0 : bounds.width), centerY = bounds.y + (south ? 0 : bounds.height);
  let scaleX = Math.max(0.0001, (target.x - centerX) * (east ? 1 : -1)) / bounds.width;
  let scaleY = Math.max(0.0001, (target.y - centerY) * (south ? 1 : -1)) / bounds.height;
  if (preserveAspect) scaleX = scaleY = Math.max(scaleX, scaleY);
  return { scaleX: finite(scaleX, 'Resize scale'), scaleY: finite(scaleY, 'Resize scale'), centerX, centerY };
}
