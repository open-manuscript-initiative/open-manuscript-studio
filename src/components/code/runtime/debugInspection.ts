import type { Point } from './debugFrames';
import type { PythonState } from './pythonDebugger';
import { watchValue } from './watch';

type Paused = Extract<PythonState, { status: 'stopped' }>;
export type Inspection = { current?: Point; previous?: Point };
export const watchLimit = 12;
const numberText = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const identifier = /^[$_\p{ID_Start}][$\p{ID_Continue}]{0,47}$/u;

// The protocol delivers display strings. Only explicitly numeric scalar
// snapshots participate in arithmetic. Never send expressions to the guest.
export function snapshot(state: Paused): Point {
  return { stack: state.frames, locals: state.variables.map(({ name, value, type, ref }) => {
    if (!ref && ['int', 'float', 'number'].includes(type) && numberText.test(value)) {
      const n = Number(value);
      if (Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER) return [name, n];
    }
    return [name, value];
  }) };
}

export function showingLocals(state: Paused) {
  return state.scopes.some(s => s.ref === state.reference && s.ref > 0 &&
    (s.name === 'Locals' || ('local' in s && s.local === true)));
}

// One history per run, scoped to the current and preceding stop. Inspecting
// a Python child object must not replace the locals or move history forward.
export function inspectionHistory() {
  let stop = 0;
  let previous = new Map<string, Point>(), current = new Map<string, Point>();
  return (state: PythonState, skipped = 0): Inspection | undefined => {
    if (state.status !== 'stopped') return;
    if (state.stop !== stop) {
      previous = stop + skipped + 1 === state.stop ? current : new Map();
      current = new Map();
      stop = state.stop;
    }
    if (!state.frames[state.selected]) return;
    const key = JSON.stringify(state.frames.slice(state.selected).map(f => [f.file, f.name]));
    if (showingLocals(state)) current.set(key, snapshot(state));
    return { current: current.get(key), previous: previous.get(key) };
  };
}

export function watchList(input: string) {
  if (input.length > 512) return;
  const names = [...new Set(input.split(',').map(s => s.trim()).filter(Boolean))];
  if (names.length > watchLimit || names.some(name =>
    !/^[\s$.\p{ID_Continue}()+*/%-]+$/u.test(name) || /[^\d]\.|\.(?!\d)/u.test(name) || !watchValue(name))) return;
  return names;
}

export function toggleWatch(list: string[] | undefined, name: string) {
  if (!list || !identifier.test(name)) return;
  const next = list.includes(name) ? list.filter(n => n !== name) : [...list, name];
  const text = next.join(', ');
  if (next.length <= watchLimit && text.length <= 512) return text;
}

export function watchedValue(name: string, inspection?: Inspection) {
  function read(point?: Point) {
    if (!point) return;
    const value = watchValue(name, point)?.value;
    if (value === undefined || (typeof value === 'object' && value !== null) ||
        (typeof value === 'number' && !Number.isFinite(value))) return;
    return String(value);
  }
  const current = read(inspection?.current);
  const previous = read(inspection?.previous);
  return { current, previous, changed: current !== undefined && previous !== undefined && previous !== current };
}

export const debugKeys = { continue: 'F5', next: 'F10', stepIn: 'F11', stepOut: 'Shift+F11', stop: 'Shift+F5' } as const;
export type DebugShortcut = keyof typeof debugKeys;
export function debugShortcut(key: string, shift: boolean, sql: boolean): DebugShortcut | undefined {
  if (key === 'F5') return shift ? 'stop' : 'continue';
  if (!shift && key === 'F10') return 'next';
  if (!sql && key === 'F11') return shift ? 'stepOut' : 'stepIn';
}
