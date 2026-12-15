import type { VectorBounds, VectorElementInfo } from './vectorDocumentEditing';
import { ImageEditingError } from '../model/imageEditing';

type Axis = 'x' | 'y';
export type Arrangement = { axis: Axis; reference: 'selection' | 'artboard' | 'key'; key?: string } & (
  { action: 'align'; fraction: 0 | .5 | 1 } | { action: 'centres' } | { action: 'gaps'; gap?: number }
);

function unsupported(): never {
  throw new ImageEditingError('unsupported-source', 'Choose suitable objects, a valid reference and enough space.');
}

/** Plan in the outer drawing space. The caller maps each translation through
 * its own parent matrix and commits the entire selection as a single edit. */
export function arrangeObjects(items: VectorElementInfo[], board: VectorBounds, rule: Arrangement) {
  const { axis, reference, action } = rule;
  const size = axis === 'x' ? 'width' : 'height';
  const fixed = rule.action === 'gaps' ? rule.gap : undefined;
  const key = items.find(item => item.id === rule.key);
  if (!['x', 'y'].includes(axis) || !['selection', 'artboard', 'key'].includes(reference) ||
    !['align', 'centres', 'gaps'].includes(action) || !items.length ||
    (reference === 'key' && (!key || (action !== 'align' && fixed === undefined))) ||
    (action === 'align' && ![0, .5, 1].includes(rule.fraction)) ||
    (fixed !== undefined && (!Number.isFinite(fixed) || fixed < 0 || fixed > 1_000_000)) ||
    items.length < (action === 'align' ? reference === 'artboard' ? 1 : 2 : reference === 'artboard' || fixed !== undefined ? 2 : 3))
    unsupported();
  const centre = ({ bounds }: VectorElementInfo) => bounds[axis] + bounds[size] / 2;
  const sorted = items.slice().sort((a, b) => centre(a) - centre(b));
  const first = sorted[0]!, last = sorted.at(-1)!;
  const min = reference === 'artboard' ? board[axis] : Math.min(...items.map(item => item.bounds[axis]));
  const max = reference === 'artboard' ? board[axis] + board[size]
    : Math.max(...items.map(item => item.bounds[axis] + item.bounds[size]));
  const start = reference === 'artboard' ? min + first.bounds[size] / 2 : centre(first);
  const end = reference === 'artboard' ? max - last.bounds[size] / 2 : centre(last);
  const span = sorted.reduce((total, item) => total + item.bounds[size], 0);
  const gap = action === 'gaps' ? fixed ?? (max - min - span) / (sorted.length - 1) : 0;
  if ((action === 'gaps' && gap < -1e-8) || (action === 'centres' && end < start)) unsupported();
  let cursor = min;
  if (reference === 'key' && key && fixed !== undefined) {
    cursor = key.bounds[axis];
    for (const item of sorted) {
      if (item === key) break;
      cursor -= item.bounds[size] + fixed;
    }
  }
  return sorted.map((item, index) => {
    const bounds = item.bounds;
    let delta: number;
    if (rule.action === 'align') {
      const target = reference === 'key' && key ? key.bounds[axis] + key.bounds[size] * rule.fraction
        : min + (max - min) * rule.fraction;
      delta = target - bounds[axis] - bounds[size] * rule.fraction;
    } else if (action === 'centres') {
      delta = start + (end - start) * index / (sorted.length - 1) - centre(item);
    } else {
      delta = cursor - bounds[axis];
      cursor += bounds[size] + gap;
    }
    return { id: item.id, delta: reference === 'key' && item === key ? 0 : delta };
  });
}

export interface GapGuide {
  kind: 'gap'; axis: Axis; cross: number; length: number; starts: [number, number];
}

/** Find neighbours in the same row or column. Three possibilities suffice:
 * between two neighbours, or extending a pair at either end. */
export function equalSpacing(box: VectorBounds, boxes: readonly VectorBounds[], axis: Axis, tolerance: number) {
  const extent = axis === 'x' ? 'width' : 'height';
  const other = axis === 'x' ? 'y' : 'x', height = axis === 'x' ? 'height' : 'width';
  const left = box[axis], right = left + box[extent];
  const end = (b: VectorBounds) => b[axis] + b[extent];
  let before: VectorBounds | undefined, after: VectorBounds | undefined;
  const overlaps = (b: VectorBounds) => Math.min(b[other] + b[height], box[other] + box[height]) > Math.max(box[other], b[other]);
  for (const b of boxes) {
    if (!overlaps(b)) continue;
    if (end(b) <= left && (!before || end(b) > end(before))) before = b;
    if (b[axis] >= right && (!after || b[axis] < after[axis])) after = b;
  }
  let match: { correction: number; guide: GapGuide } | undefined;
  function candidate(a: VectorBounds, b: VectorBounds, correction: number, length: number, starts: [number, number]) {
    const low = Math.max(a[other], b[other], box[other]);
    const high = Math.min(a[other] + a[height], b[other] + b[height], box[other] + box[height]);
    if (length <= 0 || low >= high || Math.abs(correction) > tolerance || (match && Math.abs(correction) >= Math.abs(match.correction))) return;
    match = { correction, guide: { kind: 'gap', axis, cross: (low + high) / 2, length, starts } };
  }
  if (before && after) {
    const length = (after[axis] - end(before) - box[extent]) / 2;
    candidate(before, after, end(before) + length - left, length, [end(before), after[axis] - length]);
  }
  let previous: VectorBounds | undefined, next: VectorBounds | undefined;
  for (const b of boxes) {
    if (!overlaps(b)) continue;
    if (before && end(b) <= before[axis] && (!previous || end(b) > end(previous))) previous = b;
    if (after && b[axis] >= end(after) && (!next || b[axis] < next[axis])) next = b;
  }
  if (before && previous) {
    const length = before[axis] - end(previous);
    candidate(previous, before, end(before) + length - left, length, [end(previous), end(before)]);
  }
  if (after && next) {
    const length = next[axis] - end(after);
    candidate(after, next, after[axis] - length - right, length, [after[axis] - length, end(after)]);
  }
  return match;
}
