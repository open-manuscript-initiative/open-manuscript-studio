import type { OmiFunctionPlot } from '../types/omi';

type Curve = (x: number) => number;
const functions = new Map<string, Curve>([
  ['sin', Math.sin], ['cos', Math.cos], ['tan', x => Math.abs(Math.cos(x)) < 1e-12 ? NaN : Math.tan(x)],
  ['asin', Math.asin], ['acos', Math.acos], ['atan', Math.atan], ['sqrt', Math.sqrt],
  ['exp', Math.exp], ['abs', Math.abs], ['log', Math.log], ['ln', Math.log], ['log10', Math.log10],
]);
const intervals = 400;

// Parse a small mathematical grammar. No property access, variables from the
// host or dynamic code generation. The token budget also bounds recursion.
function parse(expression: string): Curve {
  const pattern = /\s*(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[a-zA-Z]+\d*|π|\*\*|[()+*/^-])/uy;
  const tokens: string[] = [];
  while (pattern.lastIndex < expression.length) {
    const token = pattern.exec(expression)?.[1];
    if (!token || tokens.length >= 96) throw Error('Invalid expression');
    tokens.push(token);
  }
  let index = 0;
  function finite(n: number) {
    return Number.isFinite(n) ? n : NaN;
  }
  function take(token: string) {
    if (tokens[index] !== token) return false;
    index++;
    return true;
  }
  function group(): Curve {
    if (!take('(')) throw Error('Missing opening parenthesis');
    const inner = sum();
    if (!take(')')) throw Error('Missing closing parenthesis');
    return inner;
  }
  function atom(): Curve {
    if (tokens[index] === '(') return group();
    const token = tokens[index++];
    if (token === 'x') return x => x;
    if (token === 'pi' || token === 'π') return () => Math.PI;
    if (token === 'e') return () => Math.E;
    const fn = token && functions.get(token);
    if (fn) {
      const arg = group();
      return x => finite(fn(arg(x)));
    }
    const value = Number(token);
    if (!Number.isFinite(value)) throw Error('Expected number');
    return () => value;
  }
  function factor(): Curve {
    if (take('+')) return factor();
    if (take('-')) {
      const arg = factor();
      return x => -arg(x);
    }
    const base = atom();
    if (!take('^') && !take('**')) return base;
    const exponent = factor();
    return x => {
      const n = base(x);
      return Number.isFinite(n) ? finite(n ** exponent(x)) : NaN;
    };
  }
  function product(): Curve {
    let curve = factor();
    while (tokens[index] === '*' || tokens[index] === '/') {
      const multiply = take('*');
      if (!multiply) index++;
      const left = curve, right = factor();
      curve = multiply ? x => finite(left(x) * right(x)) : x => finite(left(x) / right(x));
    }
    return curve;
  }
  function sum(): Curve {
    let curve = product();
    while (tokens[index] === '+' || tokens[index] === '-') {
      const add = take('+');
      if (!add) index++;
      const left = curve, right = product();
      curve = add ? x => finite(left(x) + right(x)) : x => finite(left(x) - right(x));
    }
    return curve;
  }
  const curve = sum();
  if (index !== tokens.length) throw Error('Unexpected token');
  return curve;
}

function validRange(a: number, b: number) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.max(Math.abs(a), Math.abs(b)) <= 1e9 &&
    b - a > Math.max(1, Math.abs(a), Math.abs(b)) * 1e-11;
}

export function readPlot(value: unknown): OmiFunctionPlot | undefined {
  if (!value || typeof value !== 'object') return;
  const { expressions, xMin, xMax, yMin, yMax, xLabel, yLabel } = value as OmiFunctionPlot;
  if (!Array.isArray(expressions) || !expressions.length || expressions.length > 4 ||
      !expressions.every(s => typeof s === 'string' && s.length <= 128 && s.trim()) ||
      !validRange(xMin, xMax) || ![xLabel, yLabel].every(s => s == null || (typeof s === 'string' && s.length <= 40))) return;
  const plot: OmiFunctionPlot = { expressions: expressions.map(s => s.trim()), xMin, xMax };
  if (yMin != null || yMax != null) {
    if (yMin == null || yMax == null || !validRange(yMin, yMax)) return;
    plot.yMin = yMin;
    plot.yMax = yMax;
  }
  if (xLabel?.trim()) plot.xLabel = xLabel.trim();
  if (yLabel?.trim()) plot.yLabel = yLabel.trim();
  return plot;
}

// Reopen and export the saved samples without re-executing any formula.
export function validPlotCells(value: unknown, cells: string[][]) {
  const plot = readPlot(value);
  if (!plot || !Array.isArray(cells) || cells.length !== intervals + 2 || cells[0]?.[0] !== 'x' ||
      !plot.expressions.every((s, i) => cells[0]?.[i + 1] === s)) return false;
  return cells.every((row, i) => {
    if (!Array.isArray(row) || row.length !== plot.expressions.length + 1) return false;
    if (!i) return true;
    const x = Number(row[0]);
    if (i === 1 ? x !== plot.xMin : x <= Number(cells[i - 1]![0])) return false;
    if (i === intervals + 1 && x !== plot.xMax) return false;
    return row.every((cell, j) => {
      if (j && cell === '') return true;
      return typeof cell === 'string' && cell.length <= 32 && !!cell.trim() && Math.abs(Number(cell)) <= 1e100;
    });
  });
}

export function samplePlot(value: unknown) {
  const functionPlot = readPlot(value);
  if (!functionPlot) return;
  const { xMin, xMax, expressions } = functionPlot;
  let curves: Curve[];
  try { curves = expressions.map(parse); } catch { return; }
  const step = (xMax - xMin) / intervals;
  const cells = [['x', ...expressions]];
  const connected = curves.map(() => false);
  let visible = false;
  for (let i = 0; i <= intervals; i++) {
    const x = i === intervals ? xMax : xMin + i * step;
    const row = curves.map((fn, j) => {
      const y = fn(x);
      if (!Number.isFinite(y) || Math.abs(y) > 1e100) return '';
      const last = i && cells[i]![j + 1];
      if (last) {
        const previous = Number(last);
        const mid = fn(x - step / 2);
        // A pole between samples can flip the sign without ever sampling
        // infinity. Break the line when the midpoint escapes both endpoints.
        if (!Number.isFinite(mid) || (previous * y < 0 && (mid < Math.min(previous, y) || mid > Math.max(previous, y)))) return '';
        connected[j] = true;
        if (functionPlot.yMin === undefined || functionPlot.yMax === undefined ||
            (Math.max(previous, y) >= functionPlot.yMin && Math.min(previous, y) <= functionPlot.yMax)) visible = true;
      }
      return String(y);
    });
    cells.push([String(x), ...row]);
  }
  if (visible && connected.every(Boolean)) return { functionPlot, cells };
}
