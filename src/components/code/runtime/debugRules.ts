import { parseLines, type Breakpoints } from '../checks/breakpoints';
import { hitCounter, matchesStop, settings, type Point, type Stop } from './debugFrames';
import { showingLocals, snapshot, watchList } from './debugInspection';
import type { Breakpoint, PythonState } from './pythonDebugger';
import { formatLog, placeholders } from './watch';

export type BreakpointPlan = { points: Breakpoint[]; rules: Stop[] };
export type RuleNotice = 'unknownCondition' | 'resumeLimit';

// The bridge receives only unique file/line pairs. Always evaluate rules
// against the installed launch snapshot, never the draft currently being edited.
export function planBreakpoints(files: { id: string; name: string }[], limits: Map<string, number>,
  markers: Breakpoints): BreakpointPlan | undefined {
  const rows = files.flatMap(({ id, name: file }) => [
    ...[...parseLines(markers.lines.get(id))].map(line => ({ file, line, condition: '' })),
    ...markers.rows.filter(row => row.id === id).map(row => ({ ...row, file })),
  ]);
  const rules = settings('', new Set(), '', rows, limits)?.stops;
  if (!rules || rules.some(rule => rule.log && placeholders(rule.log).some(expr => watchList(expr)?.length !== 1))) return;
  const unique = new Map<string, Breakpoint>();
  for (const { file, line } of rules) unique.set(file + ':' + line, { file, line });
  if (unique.size > 128) return;
  return { points: [...unique.values()], rules };
}

type Paused = Extract<PythonState, { status: 'stopped' }>;
function conditionMatches(state: Paused, point: Point, rule: Stop) {
  const condition = rule.condition;
  if (!condition) return true;
  if (!showingLocals(state)) return;
  const variable = state.variables.find(v => v.name === condition.key);
  if (!variable || variable.ref || variable.value.length === 512) return;
  let actual = point.locals.find(([name]) => name === condition.key)?.[1];
  // Adapters expose bounded display strings. Do not interpret a missing,
  // truncated or incompatible value as a false condition and run past it.
  if (typeof actual === 'string') {
    if (variable.type === 'bool' || (variable.type === 'value' && typeof condition.value === 'boolean')) {
      if (!/^(true|false)$/i.test(actual)) return;
      actual = actual.toLowerCase() === 'true';
    } else if (variable.type === 'NoneType' || (variable.type === 'value' && condition.value === null && /^(null|nil|None)$/.test(actual))) {
      actual = null;
    } else if (variable.type === 'str') {
      if (!/^('[^'\\]*'|"[^"\\]*")$/.test(actual)) return;
      actual = actual.slice(1, -1);
    } else if (variable.type !== 'value') return;
  }
  if (actual === undefined || typeof actual !== typeof condition.value) return;
  return matchesStop({ stack: point.stack, locals: [[condition.key, actual]] }, [rule]);
}

export function evaluateRules(plan: BreakpointPlan, state: Paused, eligible = hitCounter()) {
  const top = state.frames[0];
  const logs: string[] = [];
  if (!top || state.selected !== 0 || state.reason !== 'breakpoint') return { resume: false, logs };
  const lines = new Set(state.breakpoints.filter(p =>
    p.verified && p.file === top.file && p.actual === top.line).map(p => p.line));
  const rules = plan.rules.filter(r => r.file === top.file && lines.has(r.line));
  if (!rules.length) return { resume: false, logs };
  const point = snapshot(state);
  let stop = false, unknown = false;
  for (const rule of eligible(rules)) {
    // Python can move a requested breakpoint to an executable line.
    const hit = conditionMatches(state, point, { ...rule, line: top.line, log: undefined });
    if (hit === undefined) { unknown = true; continue; }
    if (!hit) continue;
    if (!rule.log) stop = true;
    else logs.push(top.file + ':' + top.line + ' · ' + formatLog(rule.log, point));
  }
  return { resume: !unknown && !stop, logs, unknown };
}

// A repeated poll, a scope change or an updated breakpoint at the same stop
// must never append a second log or resume a user-visible pause.
export function ruleSession() {
  const eligible = hitCounter();
  let last = 0, skipped = 0;
  let notice: RuleNotice | undefined;
  let logs: string[] = [];
  return (plan: BreakpointPlan, state: PythonState, canResume: boolean) => {
    let resume = false, hidden = 0;
    if (state.status === 'stopped' && state.stop !== last) {
      last = state.stop;
      const decision = evaluateRules(plan, state, eligible);
      if (decision.logs.length) logs = [...logs, ...decision.logs].slice(-100);
      notice = decision.unknown ? 'unknownCondition' : undefined;
      if (canResume && decision.resume) {
        if (skipped < 100) { resume = true; skipped++; }
        else notice = 'resumeLimit';
      }
      if (!resume) { hidden = skipped; skipped = 0; }
    }
    return { resume, hidden, logs, notice: state.status === 'stopped' ? notice : undefined };
  };
}
