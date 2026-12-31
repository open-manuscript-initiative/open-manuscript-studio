import type { Breakpoint, DebugCommand, PythonState } from './pythonDebugger';

type Paused = Extract<PythonState, { status: 'stopped' }>;
type Send = (command: DebugCommand, stop: number) => Promise<PythonState>;
const same = (a: Breakpoint, b: Breakpoint) => a.file === b.file && a.line === b.line;

function exact(state: PythonState, target: Breakpoint) {
  return state.breakpoints.some(p => same(p, target) && p.verified && p.actual === target.line);
}

function preserves(state: PythonState, prior: PythonState['breakpoints']) {
  return prior.every(p => !p.verified || state.breakpoints.some(b =>
    same(b, p) && b.verified && b.actual === p.actual));
}

function combine(first: PythonState, next: PythonState): PythonState {
  return { ...next, output: (first.output + next.output).slice(-32768), truncated: first.truncated || next.truncated };
}

// Add a temporary exact stop only to the broker's installed set. The gutter
// and the user's uncommitted rules stay independent. The first visible pause
// consumes the request, even when a different breakpoint wins.
export function cursorSession(send: Send) {
  let target: Breakpoint | undefined;
  let restore: { points: Breakpoint[]; prior: PythonState['breakpoints'] } | undefined;
  async function finish(state: PythonState) {
    target = undefined;
    const saved = restore;
    restore = undefined;
    if (!saved || state.status === 'closed') return state;
    const { points, prior } = saved;
    const next = await send({ op: 'breakpoints', points }, state.stop);
    if (next.status !== 'closed' && (next.status !== 'stopped' || next.stop !== state.stop ||
        !preserves(next, prior) || next.breakpoints.length !== points.length || points.some(p => !next.breakpoints.some(b => same(p, b)))))
      throw Error('Could not restore breakpoints');
    return combine(state, next);
  }
  return {
    get target() { return target; },
    reached(state: PythonState) {
      return !!target && state.status === 'stopped' && !!state.frames[0] && same(state.frames[0], target);
    },
    async begin(paused: Paused, points: Breakpoint[], point: Breakpoint) {
      if (target) throw Error('Cursor request already active');
      let state: PythonState = { ...paused, output: '' };
      if (!points.some(p => same(p, point))) {
        if (points.length >= 128) return { state, rejected: true };
        restore = { points, prior: paused.breakpoints };
        state = await send({ op: 'breakpoints', points: [...points, point] }, paused.stop);
      }
      // Never resume on an unverified or relocated line or after losing a
      // previously confirmed breakpoint during the temporary installation.
      if (state.status !== 'stopped' || state.stop !== paused.stop || !exact(state, point) ||
          !preserves(state, paused.breakpoints)) {
        return { state: await finish(state), rejected: true };
      }
      target = point;
      return { state: combine(state, await send({ op: 'continue' }, paused.stop)), rejected: false };
    },
    finish,
  };
}
