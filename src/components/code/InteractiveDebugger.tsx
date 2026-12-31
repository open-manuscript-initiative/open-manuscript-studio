import { DebugHistory } from './DebugHistory';
import { prependStop, stopRecorder, type RecordedStop } from './runtime/debugHistory';
import { projectTools } from '../../i18n/projectTools';
import { cursorSession } from './runtime/debugCursor';
import { debugKeys, inspectionHistory, showingLocals, toggleWatch, watchedValue, watchList, type Inspection } from './runtime/debugInspection';
import { debugFile } from '../../../scripts/code-tools/debug-modes.mjs';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { debuggerCopy } from '../../i18n/pythonDebugger';
import { computation } from '../../i18n/computation';
import { BreakpointRows } from './checks/BreakpointRows';
import type { DebugSession } from './checks/breakpoints';
import { lineLimits } from './runtime/debugFrames';
import { planBreakpoints, ruleSession, type BreakpointPlan, type RuleNotice } from './runtime/debugRules';
import type { ProjectFile } from './checks/project';
import { sources, type Pairing, type Toolchain } from './runtime/toolchain';
import { openDebugger, supportsDebugger, type Breakpoint, type DebugCommand, type PythonState } from './runtime/pythonDebugger';

type Source = ProjectFile & { id: string };
type Action = Exclude<DebugCommand, { op: 'breakpoints' }> | { op: 'breakpoints'; plan: BreakpointPlan }
  | { op: 'toCursor'; point: Breakpoint };
type Run = { controller: AbortController; files: Source[]; send?: (command: Action) => void };
type Display = {
  applied?: BreakpointPlan; logs?: string[]; notice?: RuleNotice; inspection?: Inspection;
  phase: PythonState['status'] | 'starting' | 'failed'; state?: PythonState; output: string; busy?: boolean;
  cursor?: Breakpoint; cursorNote?: 'cursorRejected' | 'cursorReached' | 'cursorInterrupted';
};

export function useDebugger(pairing: Pairing | undefined, owner: string | null) {
  const [visible, show] = useState(false);
  const [watch, setWatch] = useState('');
  const [history, setHistory] = useState<RecordedStop[]>([]);
  const [display, setDisplay] = useState<Display>();
  const [run, setRun] = useState<Run>();
  const active = useRef<Run | undefined>(undefined);
  useLayoutEffect(() => {
    const dispose = () => {
      active.current?.controller.abort();
      active.current = undefined;
      setRun(undefined);
      setDisplay(undefined);
      setHistory([]);
      setWatch('');
      show(false);
    };
    window.addEventListener('pagehide', dispose);
    return () => { window.removeEventListener('pagehide', dispose); dispose(); };
  }, [pairing, owner]);
  function stop() {
    active.current?.controller.abort();
    active.current = undefined;
    setRun(undefined);
    setDisplay(prev => ({ phase: 'closed', output: prev?.output ?? '', logs: prev?.logs }));
  }
  function toCursor(point?: Breakpoint) {
    if (!run || display?.phase !== 'stopped' || display.busy) return;
    if (point) run.send?.({ op: 'toCursor', point });
    else setDisplay({ ...display, cursorNote: 'cursorRejected' });
  }
  async function start(tools: Toolchain, files: Source[], plan: BreakpointPlan) {
    if (active.current) return;
    const current: Run = { controller: new AbortController(), files };
    active.current = current;
    const { signal } = current.controller;
    setRun(current);
    setHistory([]);
    setDisplay({ phase: 'starting', output: '' });
    let timer: ReturnType<typeof setTimeout> | undefined;
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    try {
      const session = await openDebugger(tools, plan.points, signal);
      const inspect = inspectionHistory();
      const record = stopRecorder();
      const filter = ruleSession();
      const cursor = cursorSession(session.send);
      let runningToBreakpoint = true;
      let state = session.state, output = '', waiting = false, queued: Action | undefined;
      function update(next: PythonState, decision: ReturnType<typeof filter>, silent = false, cursorNote?: Display['cursorNote']) {
        if (signal.aborted) return;
        state = next;
        output = (output + next.output).slice(-32768);
        const { logs, notice } = decision;
        if (decision.resume) {
          setDisplay({ phase: 'running', logs, output, cursor: cursor.target });
          void exchange({ op: 'continue' }, true);
          return;
        }
        if (!silent) {
          const entry = record(state, decision.hidden);
          if (entry) setHistory(entries => prependStop(entries, entry));
          setDisplay({ phase: state.status, state, output, logs, notice, applied: plan,
            cursor: cursor.target, cursorNote, inspection: inspect(state, decision.hidden) });
        }
        if (state.status === 'closed') {
          current.controller.abort();
          active.current = undefined;
          setRun(undefined);
          return;
        }
        timer = setTimeout(() => void exchange({ op: 'poll' }), state.status === 'running' ? 200 : 20000);
      }
      async function exchange(command: Action, automatic = false) {
        if (signal.aborted) return;
        clearTimeout(timer);
        if (!automatic && command.op !== 'poll') setDisplay(prev => prev && { ...prev, busy: true });
        if (waiting) { queued ??= command; return; }
        waiting = true;
        try {
          let cursorNote: Display['cursorNote'];
          let next: PythonState;
          if (command.op === 'toCursor') {
            if (state.status !== 'stopped') throw Error('Not paused');
            const result = await cursor.begin(state, plan.points, command.point);
            if (result.rejected) cursorNote = 'cursorRejected';
            next = result.state;
            runningToBreakpoint = true;
          } else {
            if (command.op === 'continue') runningToBreakpoint = true;
            if (['next', 'stepIn', 'stepOut', 'pause'].includes(command.op)) runningToBreakpoint = false;
            next = await session.send(command.op === 'breakpoints'
              ? { op: 'breakpoints', points: command.plan.points } : command, state.stop);
            if (command.op === 'breakpoints') plan = command.plan;
          }
          if (signal.aborted) return;
          const reached = cursor.reached(next);
          const decision = filter(plan, next, runningToBreakpoint && !queued && !reached && command.op !== 'breakpoints');
          if (cursor.target && !decision.resume && next.status !== 'running') {
            cursorNote = reached ? 'cursorReached' : 'cursorInterrupted';
            next = await cursor.finish(next);
          }
          if (signal.aborted) return;
          waiting = false;
          const follow = queued;
          queued = undefined;
          const same = next.status === state.status && next.stop === state.stop;
          update(next, decision, command.op === 'poll' && same && !follow && !next.output && !next.truncated, cursorNote);
          if (follow && (same || (follow.op === 'pause' && next.status === 'running'))) void exchange(follow);
        } catch { fail(); }
      }
      current.send = command => void exchange(command);
      update(state, filter(plan, state, true));
    } catch { fail(); }
    function fail() {
      if (signal.aborted) return;
      current.controller.abort();
      active.current = undefined;
      setRun(undefined);
      setDisplay(prev => ({ phase: 'failed', output: prev?.output ?? '', logs: prev?.logs }));
    }
  }
  return { visible, show, run, start, stop, toCursor, display, watch, setWatch, history, clearHistory: () => setHistory([]) };
}

export function DebuggerPanel({ session, lang, tools, files, debug, disabled, configure, go, runToCursor }: {
  session: ReturnType<typeof useDebugger>; lang: string; tools?: Toolchain; files: Source[]; debug: DebugSession;
  disabled: boolean; runToCursor: () => void; configure: () => void; go: (file: Source, offset: number) => void;
}) {
  const { run, display, watch, setWatch } = session;
  const expressions = watchList(watch);
  const language = run?.files[0]?.language ?? files[0]!.language;
  const t = debuggerCopy(lang, language);
  const state = display?.state;
  const paused = state?.status === 'stopped' ? state : undefined;
  const local = paused && showingLocals(paused);
  const selected = useMemo(() => run?.files ?? tools?.files.map((f, i) => ({
    ...f, id: i ? files.find(s => s === f)?.id ?? '' : files[0]!.id,
  })) ?? [], [run, tools, files]);
  const changed = !!run && selected.some(f => !files.some(s => s.id === f.id && s.source === f.source && (!f.id || s.name === f.name)));
  const candidates = useMemo(() => selected.filter(f => debugFile(language, f.name)), [selected, language]);
  const limits = useMemo(() => lineLimits(candidates), [candidates]);
  const plan = planBreakpoints(candidates, limits, debug[0]);
  const points = plan?.points ?? [];
  const invalid = !plan;
  const frame = paused?.frames[paused.selected];
  const snippet = frame && selected.find(f => f.name === frame.file)?.source.split('\n')[frame.line - 1];
  const reason = paused?.reason;
  const cause = reason === 'breakpoint' || reason === 'entry' || reason === 'step' || reason === 'pause' ? t[reason] : reason;
  const canStart = !run && supportsDebugger(tools) && !!sources(selected);
  return <section className="code-dap" aria-label={t.title}>
    <div className="code-tools">
      <strong>{t.title}</strong>
      {display && <span role="status">{t[display.phase]} {cause && ' · ' + cause} {state?.exitCode}</span>}
      {!run && <button type="button" onClick={configure}>{t.configure}</button>}
      {!run && <button type="button" disabled={disabled || invalid || !canStart}
        onClick={() => tools && plan && void session.start(tools, selected, plan)}>{t.start}</button>}
      {run && <>
        {paused && (['continue', 'next', 'stepIn', 'stepOut'] as const).filter(op => language !== 'sql' || op === 'continue' || op === 'next').map(op =>
          <button key={op} type="button" aria-keyshortcuts={debugKeys[op]} title={t[op] + ' (' + debugKeys[op] + ')'} disabled={display?.busy} onClick={() => run.send?.({ op })}>{t[op]}</button>)}
        {paused && <button type="button" aria-keyshortcuts="Control+F10" title={projectTools(lang).toCursor + ' (Ctrl+F10)'}
          disabled={display?.busy || changed || disabled} onClick={runToCursor}>{projectTools(lang).toCursor}</button>}
        {display?.phase === 'running' && <button type="button" disabled={display?.busy} onClick={() => run.send?.({ op: 'pause' })}>{t.pause}</button>}
        <button type="button" aria-keyshortcuts={debugKeys.stop} title={t.stop + ' (' + debugKeys.stop + ')'} onClick={session.stop}>{t.stop}</button>
      </>}
      <button type="button" onClick={() => session.show(false)}>{t.hide}</button>
    </div>
    {!run && <p>{supportsDebugger(tools) ? t.hint : t.unavailable}</p>}
    {display?.cursor && <p role="status">{t.cursorRunning} · {display.cursor.file}:{display.cursor.line}</p>}
    {display?.cursorNote && <p role="status">{t[display.cursorNote]}</p>}
    {frame && <pre className="code-dap-location"><b>{frame.file}:{frame.line}</b>  {snippet?.slice(0, 512)}</pre>}
    <div><b>{t.files}</b> {selected.map(f => f.name).join(' · ')}</div>
    <div><b>{t.points}</b> {points.map(p => p.file + ':' + p.line).join(', ') || '—'}
      {run && <button type="button" disabled={!state || !!display?.cursor || display?.busy || changed || invalid}
        onClick={() => plan && run.send?.({ op: 'breakpoints', plan })}>{t.apply}</button>}
      {run && state?.breakpoints.map(p => <span key={p.file + ':' + p.line}> {p.verified ? '✓' : t.unverified} {p.file}:{p.actual}</span>)}
    </div>
    {candidates.length > 0 && <details className="debug-rules">
      <summary>{t.rules}</summary>
      <p>{t.rulesHint} {projectTools(lang).everyHint}</p>
      <fieldset className="code-debug-options" disabled={changed || disabled}>
        <BreakpointRows lang={lang} debug={debug} id={candidates[0]!.id} candidates={candidates} limits={limits} />
      </fieldset>
    </details>}
    {run && plan && display?.applied && JSON.stringify(display.applied.rules) !== JSON.stringify(plan.rules) &&
      <p role="status">{t.pending}</p>}
    {display?.notice && <p role="status">{t[display.notice]}</p>}
    {!!display?.logs?.length && <section aria-label={computation(lang).logs}>
      <strong>{computation(lang).logs}</strong><pre className="debug-logs" dir="ltr">{display.logs.join('\n')}</pre>
    </section>}
    {(changed || invalid) && <p role="alert">{changed ? t.stale : t.limit}</p>}
    {state?.truncated && <p>{t.truncated}</p>}
    <section className="debug-watches">
      <label>{t.watches}
        <input dir="ltr" spellCheck={false} autoComplete="off" maxLength={512} value={watch}
          aria-invalid={!expressions} placeholder="x, x + 2" title={t.watchHelp} onChange={event => setWatch(event.target.value)} />
      </label>
      {!expressions && <p role="alert">{t.watchError} {t.watchHelp}</p>}
      {paused && expressions?.map(expression => {
        const { current, previous, changed } = watchedValue(expression, display?.inspection);
        return <div key={expression} data-changed={changed}>
          <code dir="ltr">{expression}</code> = {changed && <span title={t.changed}><del>{previous}</del> → </span>}
          <strong>{current ?? t.missing}</strong>
        </div>;
      })}
    </section>
    {session.history.length > 0 && <DebugHistory entries={session.history} clear={session.clearHistory} expressions={expressions} t={t} />}
    {paused && run && <div className="code-dap-inspect">
      <div><strong>{t.stack}</strong>
        {!paused.frames.length && <p>{t.outside}</p>}
        {paused.frames.map((f, index) => <div key={index}><button type="button" disabled={display?.busy}
          aria-pressed={paused.selected === index} onClick={() => {
            run.send?.({ op: 'frame', index });
            const file = selected.find(s => s.name === f.file);
            if (file && !disabled && !changed) go(file, file.source.split('\n').slice(0, f.line - 1).reduce((n, s) => n + s.length + 1, 0));
          }}>{f.name} · {f.file}:{f.line}</button></div>)}
      </div>
      <div><strong>{t.variables}</strong> {paused.scopes.map(s => <button key={s.ref} type="button" disabled={display?.busy}
        aria-pressed={paused.reference === s.ref} onClick={() => run.send?.({ op: 'variables', ref: s.ref })}>{s.name === 'Locals' ? t.locals : s.name === 'Globals' ? t.globals : s.name}</button>)}
        {paused.variables.map((v, i) => {
          const next = local ? toggleWatch(expressions, v.name) : undefined;
          const pinned = expressions?.includes(v.name);
          return <div key={i}>{v.ref ? <button type="button" disabled={display?.busy}
            onClick={() => run.send?.({ op: 'variables', ref: v.ref })}>▸ {v.name}</button> : <b>{v.name}</b>} <small>{v.type}</small> <code>{v.value}</code>
            {next !== undefined && <button type="button" aria-pressed={pinned}
              aria-label={(pinned ? t.remove : t.watch) + ' ' + v.name} onClick={() => setWatch(next)}>
              {pinned ? t.remove : t.watch}
            </button>}
          </div>;
        })}
      </div>
    </div>}
    {display?.output && <div><strong>{t.output}</strong><pre>{display.output}</pre></div>}
  </section>;
}
