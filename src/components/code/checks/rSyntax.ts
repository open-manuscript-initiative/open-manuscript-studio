import type { Collect } from './dependencies';

export class RSyntaxError extends Error {
  readonly at: number;
  constructor(at: number) { super('R: unexpected token at ' + (at + 1)); this.at = at; }
}

// The checker and the isolated statistics runner share this expression grammar.
// Emit data only. No source token is interpolated into executable host code.
const priority = new Map<string, number>([['==', 1], ['!=', 1], ['<', 1], ['>', 1], ['<=', 1], ['>=', 1],
  ['+', 2], ['-', 2], ['*', 3], ['/', 3], ['%%', 4], [':', 5], ['^', 7]]);
const identifier = /^(?:\p{L}|\.(?!\d))[\p{L}\p{N}_.]*$/u;
const number = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
type Expr = [string, ...unknown[]];

export function parseR(source: string, collect?: Collect, trace = false) {
  const tokens: { value: string; at: number }[] = [];
  const lines = [0];
  for (const match of source.matchAll(/\n/g)) lines.push(match.index + 1);
  let depth = 0;
  const pattern = /[ \t\r]+|#[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|(?:\p{L}|\.(?!\d))[\p{L}\p{N}_.]*|<-|==|!=|>=|<=|%%|[\s\S]/gu;
  for (const match of source.matchAll(pattern)) {
    const value = match[0], previous = tokens.at(-1)?.value ?? '';
    if (value.startsWith('#') || /^[ \t\r]/.test(value)) continue;
    if (value === '\n' && (depth > 0 || priority.has(previous) || ['<-', '='].includes(previous))) continue;
    if (value === '(' || value === '[') depth++;
    if (value === ')' || value === ']') depth--;
    tokens.push({ value, at: match.index });
  }
  let pos = 0;
  const peek = (n = 0) => tokens[pos + n]?.value ?? '';
  const fail = (): never => { throw new RSyntaxError(tokens[pos]?.at ?? source.length); };
  function take(expected?: string) {
    if (!peek() || (expected && peek() !== expected)) fail();
    return tokens[pos++]!.value;
  }
  const name = () => identifier.test(peek()) ? take() : fail();
  function expression(min = 0, level = 0): Expr {
    if (level > 100) fail();
    const start = pos, token = peek();
    let result: Expr;
    if (token === '(') { take(); result = expression(0, level + 1); take(')'); }
    else if (token === '-' || token === '+') result = ['op', '*', ['value', take() === '-' ? -1 : 1], expression(6, level + 1)];
    else if (number.test(token)) {
      if (!Number.isFinite(Number(token))) fail();
      result = ['value', Number(take())];
    } else if (token.length > 1 && /^['"]/.test(token)) result = ['string', take()];
    else if (token === 'function') {
      const definition = lineNumber();
      take(); take('(');
      const params: string[] = [];
      while (peek() !== ')') {
        params.push(name());
        if (peek() !== ',') break;
        take(',');
      }
      if (params.length !== new Set(params).size) fail();
      take(')');
      if (peek() === '{') {
        take();
        result = ['fn', definition, params, statements(level + 1)];
        take('}');
      } else result = ['fn', definition, params, [statement(level + 1, false)]];
    } else {
      const key = name();
      result = ['var', key];
      if (peek() === '(') {
        take();
        const args: [string, Expr][] = [];
        if (peek() !== ')') for (;;) {
          let label = '';
          if (peek(1) === '=') { label = name(); take('='); }
          const at = tokens[pos]?.at ?? source.length;
          const value = expression(0, level + 1);
          if ((key === 'source' || key === 'omi.data') && !args.length && value[0] === 'string') {
            const path = String(value[1]).slice(1, -1);
            if (path && !path.includes('\\')) collect?.({ from: at + 1, to: at + 1 + path.length, name: path, kind: key === 'source' ? 'file' : 'data' });
          }
          args.push([label, value]);
          if (peek() !== ',') break;
          take(',');
        }
        take(')');
        result = ['call', key, args];
      }
    }
    let chain = 0;
    while (peek() === '[' || peek() === '$' || (priority.get(peek()) ?? -1) >= min) {
      if (++chain > 100) fail();
      const op = take();
      if (op === '$') result = ['field', result, name()];
      else if (op === '[') { result = ['index', result, expression(0, level + 1)]; take(']'); }
      else result = ['op', op, result, expression(priority.get(op)! + (op === '^' ? 0 : 1), level + 1)];
    }
    if (pos - start > 50000) fail();
    return result;
  }
  function lineNumber() {
    const offset = tokens[pos]?.at ?? source.length;
    let low = 0, high = lines.length;
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      if (lines[mid]! <= offset) low = mid; else high = mid;
    }
    return low + 1;
  }
  function statement(level: number, assignment: boolean): Expr {
    const line = trace ? lineNumber() : 0;
    let row: Expr;
    if (assignment && identifier.test(peek()) && ['<-', '='].includes(peek(1))) {
      const key = name();
      take();
      row = ['set', key, expression(0, level)];
    } else row = expression(0, level);
    return trace ? ['line', line, row] : row;
  }
  function statements(level: number) {
    const rows: Expr[] = [];
    while (peek() && peek() !== '}') {
      if ([';', '\n'].includes(peek())) { take(); continue; }
      rows.push(statement(level, true));
      if (!['', '}', ';', '\n'].includes(peek())) fail();
    }
    return rows;
  }
  const result = statements(0);
  if (peek()) fail();
  return result;
}
