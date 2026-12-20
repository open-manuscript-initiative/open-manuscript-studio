import type { ObjectTree, Point, Scalar } from './debugFrames';

type Value = ObjectTree | Scalar | undefined;
const identifier = /^[$_\p{ID_Start}][$\p{ID_Continue}]{0,47}$/u;

// Evaluate only the serialized snapshot. No guest calls, coercion or host property lookups.
export function watchValue(expression: string, point?: Point) {
  if (!expression || expression.length > 128) return;
  const tokens = expression.match(/[$_\p{ID_Start}][$\p{ID_Continue}]*|\d+(?:\.\d+)?|"(?:[^"\\]|\\.)*"|\S/gu) ?? [];
  const roots = new Set<string>();
  let i = 0;
  function atom(): Value {
    const token = tokens[i++] ?? '';
    if (token === '(') {
      const result = sum();
      if (tokens[i++] !== ')') throw SyntaxError();
      return result;
    }
    if (token === '-') {
      const n = atom();
      return typeof n === 'number' ? -n : undefined;
    }
    if (/^\d/.test(token)) return Number(token);
    if (!identifier.test(token)) throw SyntaxError();
    roots.add(token);
    let value: Value = point?.locals.find(([name]) => name === token)?.[1];
    if (value === undefined) value = point?.objects?.find(([name]) => name === token)?.[1];
    while (tokens[i] === '.' || tokens[i] === '[') {
      const bracket = tokens[i++] === '[';
      let key = tokens[i++] ?? '';
      if (bracket) {
        if (tokens[i++] !== ']' || !/^(?:\d+|".*")$/.test(key)) throw SyntaxError();
        if (key.startsWith('"')) key = JSON.parse(key);
      } else if (!identifier.test(key)) throw SyntaxError();
      value = value && typeof value === 'object' ? value.items.find(([k]) => k === key)?.[1] : undefined;
    }
    return value;
  }
  function binary(next: () => Value, ops: string[]): Value {
    let a = next();
    while (ops.includes(tokens[i] ?? '')) {
      const op = tokens[i++];
      const b = next();
      if (typeof a !== 'number' || typeof b !== 'number') a = undefined;
      else {
        a = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : op === '/' ? a / b : a % b;
        if (!Number.isFinite(a)) a = undefined;
      }
    }
    return a;
  }
  function sum(): Value { return binary(() => binary(atom, ['*', '/', '%']), ['+', '-']); }
  try {
    const value = sum();
    if (i === tokens.length) return { value, roots: [...roots] };
  } catch { return; }
}

export function placeholders(log: string) {
  return [...log.matchAll(/\{([^{}]*)\}/g)].map(match => match[1]!);
}

export function formatLog(log: string, point: Point) {
  return log.replace(/\{([^{}]*)\}/g, (_, expr: string) => {
    const value = watchValue(expr, point)?.value;
    return value && typeof value === 'object' ? value.kind : JSON.stringify(value) ?? '?';
  }).slice(0, 512);
}
