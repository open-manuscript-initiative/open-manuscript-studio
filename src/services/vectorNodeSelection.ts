import { ImageEditingError } from '../model/imageEditing';
import { invertVectorMatrix, transformVectorPoint, type VectorBounds, type VectorMatrix, type VectorPathSegment } from './vectorDocumentEditing';
import type { VectorPoint } from './vectorDrawingTools';

type Path = readonly VectorPathSegment[];
export type NodePlacement =
  | { type: 'move'; dx: number; dy: number; space?: 'local' | 'canvas' }
  | { type: 'align'; axis: 'x' | 'y'; reference: number }
  | { type: 'distribute'; axis: 'x' | 'y' };

function invalid(): never { throw new ImageEditingError('invalid-source', 'Select editable path nodes.'); }

/** An explicit return to M immediately before Z shares the first anchor.
 * Never merge equal coordinates across contours or on an open path. */
export function vectorNodeLayout(path: Path) {
  const anchors: number[] = [], canonical: number[] = [], origins: number[] = [], previous: number[] = [];
  let origin = 0, prior = 0;
  path.forEach((s, i) => {
    if (s.command === 'M') origin = i;
    origins.push(origin);
    previous.push(prior);
    if (s.command === 'Z') { canonical.push(-1); prior = origin; return; }
    const start = path[origin]!;
    const seam = i !== origin && path[i + 1]?.command === 'Z' && s.x === start.x && s.y === start.y;
    canonical.push(seam ? origin : i);
    if (!seam) anchors.push(i);
    prior = canonical[i]!;
  });
  return { anchors, canonical, origins, previous };
}

export function vectorNodesInBox(path: Path, matrix: VectorMatrix, box: VectorBounds) {
  return vectorNodeLayout(path).anchors.filter(index => {
    const s = path[index]!, p = transformVectorPoint(matrix, s.x!, s.y!);
    return p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height;
  });
}

function selectedNodes(canonical: number[], indices: readonly number[]) {
  if (!indices.length || indices.length > canonical.length) invalid();
  return new Set(indices.map(index => {
    if (!Number.isSafeInteger(index) || !(canonical[index]! >= 0)) invalid();
    return canonical[index]!;
  }));
}

/** Compute all deltas from one snapshot. Moving adjacent nodes sequentially
 * could create accidental seams or move their common controls twice. */
export function placeVectorNodes(path: Path, matrix: VectorMatrix, indices: readonly number[], action: NodePlacement): VectorPathSegment[] {
  const { canonical, previous } = vectorNodeLayout(path);
  const selected = selectedNodes(canonical, indices);
  const deltas = new Map<number, VectorPoint>();
  const inverse = action.type === 'move' && action.space === 'local' ? undefined : invertVectorMatrix(matrix);
  const localDelta = (dx: number, dy: number) => {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) invalid();
    // Displacements use the linear part only, even inside translated groups.
    return inverse ? { x: inverse[0] * dx + inverse[2] * dy, y: inverse[1] * dx + inverse[3] * dy } : { x: dx, y: dy };
  };
  if (action.type === 'move') {
    const delta = localDelta(action.dx, action.dy);
    for (const index of selected) deltas.set(index, delta);
  } else {
    if (selected.size < (action.type === 'align' ? 2 : 3)) invalid();
    const axis = action.axis;
    const points = Array.from(selected, index => {
      const s = path[index]!;
      return { index, value: transformVectorPoint(matrix, s.x!, s.y!)[axis] };
    }).sort((a, b) => a.value - b.value || a.index - b.index);
    const start = points[0]!.value, end = points.at(-1)!.value;
    const reference = action.type === 'align' ? points.find(p => p.index === canonical[action.reference]) : undefined;
    if (action.type === 'align' && !reference) invalid();
    points.forEach(({ index, value }, i) => {
      const target = reference ? reference.value : i === points.length - 1 ? end : start + (end - start) * i / (points.length - 1);
      const delta = target - value;
      deltas.set(index, localDelta(axis === 'x' ? delta : 0, axis === 'y' ? delta : 0));
    });
  }
  return path.map((s, i) => {
    const result = { ...s };
    const from = deltas.get(previous[i]!), to = deltas.get(canonical[i]!);
    if (to) { result.x! += to.x; result.y! += to.y; }
    if (s.command === 'C') {
      if (from) { result.x1! += from.x; result.y1! += from.y; }
      if (to) { result.x2! += to.x; result.y2! += to.y; }
    } else if (s.command === 'Q' && from && to) {
      // A quadratic has one shared control. Keep the existing single-end
      // behaviour, translating the control with the chord when both ends move.
      result.x1! += (from.x + to.x) / 2;
      result.y1! += (from.y + to.y) / 2;
    }
    return result;
  });
}

/** Reject the entire deletion if any affected subpath would lose its last
 * drawable segment. Unselected counters and their winding stay untouched. */
export function removeVectorNodes(path: Path, indices: readonly number[]) {
  const { canonical, anchors, origins } = vectorNodeLayout(path);
  const selected = selectedNodes(canonical, indices);
  const affected = new Set(Array.from(selected, index => origins[index]!));
  const remaining = new Map<number, number>();
  for (const index of anchors) {
    const origin = origins[index]!;
    if (!selected.has(index)) remaining.set(origin, (remaining.get(origin) ?? 0) + 1);
  }
  if (Array.from(affected).some(origin => (remaining.get(origin) ?? 0) < 2)) invalid();
  const result: VectorPathSegment[] = [];
  // Keep the focus on the same contour after a deletion, especially when
  // editing a small counter nested inside the outline of a letter.
  const primary = canonical[indices[0]!]!;
  let needsStart = false, nodeIndex = -1, distance = Infinity;
  path.forEach((s, index) => {
    if (s.command === 'M') needsStart = true;
    if (affected.has(origins[index]!) && path[index - 1]?.command === 'Z' && s.command !== 'M') invalid();
    if (selected.has(canonical[index]!)) return;
    if (origins[index] === origins[primary] && canonical[index] === index && Math.abs(index - primary) <= distance) {
      nodeIndex = result.length; distance = Math.abs(index - primary);
    }
    if (needsStart && s.command !== 'Z') {
      result.push({ command: 'M', x: s.x!, y: s.y! });
      needsStart = false;
    } else result.push({ ...s });
  });
  if (nodeIndex < 0) invalid();
  return { segments: result, nodeIndex };
}
