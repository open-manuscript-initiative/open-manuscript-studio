// Adapted from OMI #409 (scripts/merge-graph-items.mjs), MIT.
// Copyright (c) 2026 Open Manuscript Initiative Contributors
type ChooseItem = (position: number, base: string, local?: string, remote?: string) => string | undefined;

// List entries do not have persistent IDs. Use unchanged, unique strings as
// anchors. Only a single unmatched pair identifies a replacement unambiguously.
function align(base: string[], side: string[], positions: Map<string, number>, placements: Map<string, string>) {
  if (new Set(side).size !== side.length || side.some(s => !s.trim())) return;
  const values = new Array<string | undefined>(base.length);
  const gaps = new Map<number, string[]>();
  let start = 0, pending: string[] = [];
  for (const value of [...side, undefined]) {
    if (value !== undefined && !positions.has(value)) {
      pending.push(value);
      continue;
    }
    const end = value === undefined ? base.length : positions.get(value)!;
    if (end < start) return;
    if (pending.length) {
      const insert = start === end;
      if (!insert && (end !== start + 1 || pending.length !== 1)) return;
      const location = (insert ? 'gap:' : 'item:') + start;
      for (const item of pending) {
        if (placements.has(item) && placements.get(item) !== location) return;
        placements.set(item, location);
      }
      if (insert) gaps.set(start, pending);
      else values[start] = pending[0];
    }
    if (end < base.length) values[end] = value;
    start = end + 1;
    pending = [];
  }
  return { values, gaps };
}

// Keep both insertion orders. Break ties between unrelated additions by exact
// UTF-16 value so the result does not depend on which editor wrote first.
function weave(a: string[] = [], b: string[] = []) {
  const result = [];
  let i = 0, j = 0;
  const left = new Set(a), right = new Set(b);
  while (i < a.length || j < b.length) {
    const x = a[i], y = b[j];
    const canX = x !== undefined && (x === y || !right.has(x));
    const canY = y !== undefined && (x === y || !left.has(y));
    if (!canX && !canY) return;
    const next = canX && (!canY || x < y) ? x : y;
    if (next === x) i++;
    if (next === y) j++;
    result.push(next);
  }
  return result;
}

function sequence(arrays: string[][], choose: ChooseItem) {
  const [base, left, right] = arrays;
  if (arrays.some(a => a.length > 256)) return;
  const positions = new Map(base.map((v, i) => [v, i]));
  if (positions.size !== base.length || base.some(s => !s.trim())) return;
  const placements = new Map();
  const a = align(base, left, positions, placements);
  const b = align(base, right, positions, placements);
  if (!a || !b) return;
  // Establish all insertion positions before requesting any item choices.
  const gaps = Array.from({ length: base.length + 1 }, (_, i) => weave(a.gaps.get(i), b.gaps.get(i)));
  if (gaps.some(g => !g)) return;
  const result = [];
  for (let i = 0; i < base.length; i++) {
    result.push(...gaps[i]!);
    const x = a.values[i], y = b.values[i];
    let value;
    if (x === y || x === base[i]) value = y;
    else if (y === base[i]) value = x;
    else value = choose(i, base[i], x, y);
    if (value !== undefined) result.push(value);
  }
  return result.concat(gaps[base.length]!);
}

export function mergeList(values: unknown[], choose: ChooseItem) {
  if (values.every((v): v is string[] => Array.isArray(v) && v.every(s => typeof s === 'string')))
    return sequence(values, choose);
  if (!values.every((v): v is string => typeof v === 'string')) return;
  const breaks = new Set(values.flatMap(value => value.match(/\r\n|\r|\n/g) ?? []));
  if (breaks.size > 1 || breaks.has('\r')) return;
  const [separator = '\n'] = breaks;
  const arrays = values.map(v => v === '' ? [] : v.split(separator));
  return sequence(arrays, choose)?.join(separator);
}
