import { debugKeys, inspectionHistory, showingLocals, toggleWatch, watchedValue, watchList, type Inspection } from './runtime/debugInspection';
import { debugFile } from '../../../scripts/code-tools/debug-modes.mjs';
import { useLayoutEffect, useRef, useState } from 'react';
import { debuggerCopy } from '../../i18n/pythonDebugger';
import { parseLines, type Breakpoints } from './checks/breakpoints';
import type { ProjectFile } from './checks/project';
import { sources, type Pairing, type Toolchain } from './runtime/toolchain';
import { openDebugger, supportsDebugger, type Breakpoint, type DebugCommand, type PythonState } from './runtime/pythonDebugger';

type Source = ProjectFile & { id: string };
type Run = { controller: AbortController; files: Source[]; send?: (command: DebugCommand) => void };
type Display = { inspection?: Inspection; phase: PythonState['status'] | 'starting' | 'failed'; state?: PythonState; output: string; busy?: boolean };

export function useDebugger(pairing: Pairing | undefined, owner: string | null) {
  const [visible, show] = useState(false);
  const [watch, setWatch] = useState('');
  const [display, setDisplay] = useState<Display>();
  const [run, setRun] = useState<Run>();
  const active = useRef<Run | undefined>(undefined);
  useLayoutEffect(() => {
    const dispose = () => {
      active.current?.controller.abort();
      active.current = undefined;
      setRun(undefined);
      setDisplay(undefined);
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
    setDisplay(prev => ({ phase: 'closed', output: prev?.output ?? '' }));
  }
  async function start(tools: Toolchain, files: Source[], points: Breakpoint[]) {
    if (active.current) return;
    const current: Run = { controller: new AbortController(), files };
    active.current = current;
    const { signal } = current.controller;
    setRun(current);
    setDisplay({ phase: 'starting', output: '' });
    let timer: ReturnType<typeof setTimeout> | undefined;
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    try {
      const session = await openDebugger(tools, points, signal);
      const inspect = inspectionHistory();
      let state = session.state, output = '', waiting = false, queued: DebugCommand | undefined;
      function update(next: PythonState, silent = false) {
        if (signal.aborted) return;
        state = next;
        output = (output + next.output).slice(-32768);
        if (!silent) setDisplay({ phase: state.status, state, output, inspection: inspect(state) });
        if (state.status === 'closed') {
          current.controller.abort();
          active.current = undefined;
          setRun(undefined);
          return;
        }
        timer = setTimeout(() => void exchange({ op: 'poll' }), state.status === 'running' ? 200 : 20000);
      }
      async function exchange(command: DebugCommand) {
        if (signal.aborted) return;
        clearTimeout(timer);
        if (command.op !== 'poll') setDisplay(prev => prev && { ...prev, busy: true });
        if (waiting) { queued ??= command; return; }
        waiting = true;
        try {
          const next = await session.send(command, state.stop);
          if (signal.aborted) return;
          waiting = false;
          const follow = queued;
          queued = undefined;
          const same = next.status === state.status && next.stop === state.stop;
          update(next, command.op === 'poll' && same && !follow && !next.output && !next.truncated);
          if (follow && same) void exchange(follow);
        } catch { fail(); }
      }
      current.send = command => void exchange(command);
      update(state);
    } catch { fail(); }
    function fail() {
      if (signal.aborted) return;
      current.controller.abort();
      active.current = undefined;
      setRun(undefined);
      setDisplay(prev => ({ phase: 'failed', output: prev?.output ?? '' }));
    }
  }
  return { visible, show, run, start, stop, display, watch, setWatch };
}

export function DebuggerPanel({ session, lang, tools, files, markers, disabled, configure, go }: {
  session: ReturnType<typeof useDebugger>; lang: string; tools?: Toolchain; files: Source[]; markers: Breakpoints;
  disabled: boolean; configure: () => void; go: (file: Source, offset: number) => void;
}) {
  const { run, display, watch, setWatch } = session;
  const expressions = watchList(watch);
  const language = run?.files[0]?.language ?? files[0]!.language;
  const t = debuggerCopy(lang, language);
  const state = display?.state;
  const paused = state?.status === 'stopped' ? state : undefined;
  const local = paused && showingLocals(paused);
  const selected = run?.files ?? tools?.files.map((f, i) => ({ ...f, id: i ? files.find(s => s === f)?.id ?? '' : files[0]!.id })) ?? [];
  const changed = !!run && selected.some(f => !files.some(s => s.id === f.id && s.source === f.source && (!f.id || s.name === f.name)));
  const points = selected.filter(f => debugFile(language, f.name)).flatMap(f =>
    [...parseLines(markers.lines.get(f.id))].map(line => ({ file: f.name, line })));
  const invalid = points.length > 128 || points.some(p => p.line > selected.find(f => f.name === p.file)!.source.split('\n').length);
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
        onClick={() => tools && void session.start(tools, selected, points)}>{t.start}</button>}
      {run && <>
        {paused && (['continue', 'next', 'stepIn', 'stepOut'] as const).filter(op => language !== 'sql' || op === 'continue' || op === 'next').map(op =>
          <button key={op} type="button" aria-keyshortcuts={debugKeys[op]} title={t[op] + ' (' + debugKeys[op] + ')'} disabled={display?.busy} onClick={() => run.send?.({ op })}>{t[op]}</button>)}
        {state?.status === 'running' && <button type="button" disabled={display?.busy} onClick={() => run.send?.({ op: 'pause' })}>{t.pause}</button>}
        <button type="button" aria-keyshortcuts={debugKeys.stop} title={t.stop + ' (' + debugKeys.stop + ')'} onClick={session.stop}>{t.stop}</button>
      </>}
      <button type="button" onClick={() => session.show(false)}>{t.hide}</button>
    </div>
    {!run && <p>{supportsDebugger(tools) ? t.hint : t.unavailable}</p>}
    {frame && <pre className="code-dap-location"><b>{frame.file}:{frame.line}</b>  {snippet?.slice(0, 512)}</pre>}
    <div><b>{t.files}</b> {selected.map(f => f.name).join(' · ')}</div>
    <div><b>{t.points}</b> {points.map(p => p.file + ':' + p.line).join(', ') || '—'}
      {run && <button type="button" disabled={!state || display?.busy || changed || invalid}
        onClick={() => run.send?.({ op: 'breakpoints', points })}>{t.apply}</button>}
      {run && state?.breakpoints.map(p => <span key={p.file + ':' + p.line}> {p.verified ? '✓' : t.unverified} {p.file}:{p.actual}</span>)}
    </div>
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
