import { placeholders, watchValue } from './watch';
import type { ProjectFile } from '../checks/project';

export type Scalar = string | number | boolean | null;
export type StackEntry = { file: string; name: string; line: number };
export type ObjectTree = { kind: string; items: [string, Scalar | ObjectTree][]; cut?: boolean };
export type Point = { exception?: string; objects?: [string, ObjectTree][]; stack: StackEntry[]; locals: [string, Scalar][] };
export type Stop = { every?: number; log?: string; file: string; line: number; condition?: { key: string; op: string; value: Scalar } };
export type Settings = { exceptions?: boolean; stops: Stop[]; watches: string[] };
export const rowLimit = 32768;

const identifier = /^[$_\p{ID_Start}][$\p{ID_Continue}]{0,47}$/u;
const scalar = (v: unknown) => v === null || typeof v === 'boolean' ||
  (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER) ||
  (typeof v === 'string' && v.length <= 128);

export function settings(entry: string, lines: Set<number>, watches: string,
  rows: { file: string; line: number; condition: string; log?: string; every?: number }[], limits: Map<string, number>): Settings | undefined {
  const stops: Stop[] = [...lines].map(line => ({ file: entry, line }));
  const names = [...new Set(watches.split(',').flatMap(text => {
    const words = text.trim().split(/\s+/);
    return words.every(word => identifier.test(word)) ? words : [text.trim()];
  }).filter(Boolean))];
  if (names.length > 12 || names.some(name => !watchValue(name))) return;
  for (const { file, line, condition, log, every } of rows) {
    if (every !== undefined && (!Number.isInteger(every) || every < 1 || every > 1000000)) return;
    const target: Stop = { file, line };
    if (log?.trim()) target.log = log;
    if (every !== undefined) target.every = every;
    if (log && (log.length > 192 || placeholders(log).some(expr => !watchValue(expr)))) return;
    if (!Number.isInteger(line) || line < 1 || line > (limits.get(file) ?? 0)) return;
    if (!condition.trim()) { stops.push(target); continue; }
    const match = /^(\S+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/u.exec(condition.trim());
    if (!match || !identifier.test(match[1]!)) return;
    const [, key, op, literal] = match;
    let value: Scalar;
    try {
      if (/^'[^'\\]*'$/.test(literal!)) value = literal!.slice(1, -1);
      else if (['None', 'nil'].includes(literal!)) value = null;
      else value = JSON.parse(/^(True|False)$/.test(literal!) ? literal!.toLowerCase() : literal!);
    } catch { return; }
    if (!scalar(value) || (typeof value !== 'number' && !['==', '!='].includes(op!))) return;
    stops.push({ ...target, condition: { key: key!, op: op!, value } });
  }
  return { stops, watches: names };
}

// One count per requested location and visit, even when several rules
// share a line. Evaluate conditions only on eligible visits.
export function hitCounter() {
  const counts = new Map<string, number>();
  return (matches: Stop[]) => {
    if (!matches.some(rule => rule.every)) return matches;
    const visited = new Set<string>();
    return matches.filter(rule => {
      if (!rule.every) return true;
      const key = rule.file + ':' + rule.line;
      if (!visited.has(key)) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        visited.add(key);
      }
      return counts.get(key)! % rule.every === 0;
    });
  };
}

export function matchesStop({ stack, locals }: Point, stops: Stop[]) {
  const top = stack[0]!;
  return stops.some(({ file, line, condition, log }) => {
    if (log) return false;
    if (file !== top.file || line !== top.line) return false;
    if (!condition) return true;
    const { key, op, value } = condition;
    const actual = locals.find(([name]) => name === key)?.[1];
    if (actual === undefined) return false;
    if (op === '==') return actual === value;
    if (op === '!=') return actual !== value;
    if (typeof actual !== 'number' || typeof value !== 'number') return false;
    return op === '<' ? actual < value : op === '<=' ? actual <= value :
      op === '>' ? actual > value : op === '>=' && actual >= value;
  });
}

export function lineLimits(files: ProjectFile[]) {
  return new Map(files.map(f => [f.name, f.source.split('\n').length]));
}

// Treat guest output as untrusted, even on the private debug channel.
export function readPoint(data: unknown, limits: Map<string, number>): Point | undefined {
  if (!data || typeof data !== 'object') return;
  const { stack, locals, objects, exception } = data as Partial<Point>;
  if (exception !== undefined && (typeof exception !== 'string' || exception.length > 96)) return;
  if (!Array.isArray(stack) || !stack.length || stack.length > 32 || !Array.isArray(locals) || locals.length > 40) return;
  for (const frame of stack) {
    if (!frame || typeof frame.name !== 'string' || frame.name.length > 96 ||
        !Number.isInteger(frame.line) || frame.line < 1 || frame.line > (limits.get(frame.file) ?? 0)) return;
  }
  for (const pair of locals) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' ||
        pair[0].length > 96 || !scalar(pair[1])) return;
  }
  const base = exception ? { stack, locals, exception } : { stack, locals };
  if (objects === undefined) return base;
  let remaining = 48;
  const pair = (row: unknown): row is [string, unknown] =>
    Array.isArray(row) && row.length === 2 && typeof row[0] === 'string' && row[0].length <= 96;
  function tree(value: unknown, depth: number): boolean {
    if (!value || typeof value !== 'object' || depth > 3) return false;
    const { kind, items, cut } = value as ObjectTree;
    return ['Array', 'Object', 'dict', 'list', 'tuple', 'table', 'instance', 'cycle', 'accessor', 'other'].includes(kind) &&
      (cut === undefined || typeof cut === 'boolean') && Array.isArray(items) && items.length <= 8 &&
      items.every(item => --remaining >= 0 && pair(item) && (scalar(item[1]) || tree(item[1], depth + 1)));
  }
  if (!Array.isArray(objects) || objects.length > 12 || !objects.every(p => pair(p) && tree(p[1], 0))) return;
  return { ...base, objects };
}

export function decodePoint(row: string, limits: Map<string, number>) {
  if (!row.startsWith('@omi:{') || row.length > rowLimit) return;
  try { return readPoint(JSON.parse(row.slice(5)), limits); }
  catch { return; }
}

export type Advance = 'into' | 'over' | 'out' | 'continue' | { file: string; line: number };

// Use the depth at the last suspension, not the last event. A real breakpoint
// inside a callee still wins over step-over, step-out or run-to-cursor.
export function shouldPause(point: Point, stops: Stop[], advance: Advance, depth: number) {
  if (advance === 'into' || matchesStop(point, stops)) return true;
  if (advance === 'over') return point.stack.length <= depth;
  if (advance === 'out') return point.stack.length < depth;
  if (advance === 'continue') return false;
  return point.stack[0]!.file === advance.file && point.stack[0]!.line === advance.line;
}
