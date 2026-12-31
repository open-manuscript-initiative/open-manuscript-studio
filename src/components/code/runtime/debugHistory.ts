import { showingLocals, snapshot, type Inspection } from './debugInspection';
import type { Point } from './debugFrames';
import type { PythonState } from './pythonDebugger';

export type RecordedStop = {
  stop: number; prior: number; reason: string; truncated: boolean; point: Point; hasLocals: boolean;
};

// Only the initial view of a visible pause belongs in the timeline. Keep
// the last token even after clearing, so a late poll cannot restore a stop.
export function stopRecorder() {
  let last = 0;
  return (state: PythonState, hidden: number): RecordedStop | undefined => {
    if (state.status !== 'stopped' || state.stop <= last) return;
    last = state.stop;
    if (state.selected !== 0 || !state.frames.length) return;
    const stack = state.frames.map(({ file, name, line }) => ({ file, name, line }));
    const hasLocals = showingLocals(state);
    const locals = hasLocals ? snapshot(state).locals : [];
    return { stop: last, prior: last - hidden - 1, reason: state.reason, truncated: state.truncated,
      point: { stack, locals }, hasLocals };
  };
}

export function prependStop(entries: RecordedStop[], entry: RecordedStop) {
  return [entry, ...entries.slice(0, 29)];
}

export function recordedInspection(entry: RecordedStop, prior?: RecordedStop): Inspection {
  if (!entry.hasLocals) return {};
  const current = entry.point;
  const previous = prior?.hasLocals && prior.stop === entry.prior && prior.point.stack.length === current.stack.length &&
    current.stack.every((f, i) => f.file === prior.point.stack[i].file && f.name === prior.point.stack[i].name)
    ? prior.point : undefined;
  return { current, previous };
}
