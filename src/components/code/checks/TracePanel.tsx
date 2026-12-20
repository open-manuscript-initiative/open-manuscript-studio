import { computation } from '../../../i18n/computation';
import { EditorView } from '@codemirror/view';
import { highlightStop } from './debugGutter';
import { newSession, parseLines, withLines, type DebugSession } from './breakpoints';
import { lineLimits, settings, type Advance } from '../runtime/debugFrames';
import { DebugStack } from './DebugStack';
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { projectTools } from '../../../i18n/projectTools';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { runLocalSource } from '../runtime/localRun';
import { liveRun, type LiveFrame } from '../runtime/liveRun';
import { canRun } from '../runtime/protocol';
import type { ProjectFile, ProjectReport } from './project';

export function TracePanel({ files, reports, lang, busy, jump, debug, view }: {
  reports: ProjectReport; debug: DebugSession; view: RefObject<EditorView | null>;
  files: (ProjectFile & { id: string })[]; lang: string; busy: boolean; jump: (pos: { from: number; to: number }) => void;
}) {
  const copy = projectTools(lang);
  const calc = computation(lang);
  const [logs, setLogs] = useState<string[]>([]);
  const code = codeEditorCopy(lang);
  const { language, source, id, name } = files[0]!;
  const [frame, pause] = useState<LiveFrame>();
  const [live, setLive] = useState(false);
  const [previous, remember] = useState<LiveFrame>();
  const [markers, setMarkers] = debug;
  const { rows, watch } = markers;
  const lines = markers.lines.get(id) ?? '';
  const update = (rows: typeof markers.rows) => setMarkers(prev => ({ ...prev, rows }));
  const limits = useMemo(() => lineLimits(files), [files]);
  const [position, move] = useState(0);
  const [frames, load] = useState<{ line: number; values: string }[]>([]);
  const [status, report] = useState('');
  const [running, setRunning] = useState(false);
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), []);
  const current = frame?.stack[0];
  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor || !current || current.file !== name || current.line > editor.state.doc.lines) return;
    const pos = editor.state.doc.line(current.line).from;
    editor.dispatch({ effects: [highlightStop.of(current.line), EditorView.scrollIntoView(pos, { y: 'nearest' })] });
    return () => {
      if (editor.dom.isConnected) editor.dispatch({ effects: highlightStop.of(0) });
    };
  }, [current, view, name]);
  if (!canRun(language) || language === 'sql' || language === 'r') return null;
  const stops = parseLines(lines);
  const supported = language.endsWith('script') || ('Suspending' in WebAssembly && 'promising' in WebAssembly);
  // A parked, unrelated program must not stop the entry's default first step.
  const reachable = new Set([0]);
  for (const index of reachable) for (const dependency of reports[index]!.links) reachable.add(dependency);
  const candidates = files.filter((file, i) => reachable.has(i) && (file.language === language ||
    (language.endsWith('script') && file.language.endsWith('script'))));
  const others = candidates.slice(1).flatMap(file =>
    [...parseLines(markers.lines.get(file.id))].map(line => ({ file: file.name, line, condition: '' })));
  const rules = rows.flatMap(row => {
    const file = candidates.find(item => item.id === row.id);
    return file ? [{ ...row, file: file.name }] : [];
  });
  const config = settings(name, stops, watch, [...rules, ...others], limits);
  function resume(step: Advance) {
    if (!config || !frame) return;
    remember(frame);
    frame.resume(step, config.stops);
    pause(undefined);
  }
  async function start() {
    if (!config || busy || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    remember(undefined);
    setLogs([]);
    setLive(true);
    setRunning(true);
    load([]);
    report('');
    try {
      const result = await liveRun(files, { ...config, exceptions: markers.exceptions }, controller.signal, pause,
        undefined, undefined, message => setLogs(current => [...current, message || calc.more]));
      report(controller.signal.aborted ? code.stopped : code[result.status] +
        ('output' in result && result.output ? '\n' + result.output : ''));
    } catch { report(controller.signal.aborted ? code.stopped : code.unavailable); }
    finally { active.current = null; remember(undefined); pause(undefined); setRunning(false); setLive(false); }
  }
  const next = frames.findIndex((f, i) => i > position && stops.has(f.line));
  const step = frames[position];
  const text = step && source.split('\n')[step.line - 1];
  async function record() {
    if (!canRun(language) || busy || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setRunning(true);
    load([]);
    report('');
    try {
      const result = await runLocalSource(language, source, controller.signal, { current: null }, undefined, files, true);
      if (controller.signal.aborted) return;
      const count = source.split('\n').length;
      const output = 'output' in result ? result.output : '';
      const steps = [...output.matchAll(/^@omi:(\d+):(.*)$/gm)].flatMap(([, n, values]) =>
        Number(n) > 0 && Number(n) <= count ? [{ line: Number(n), values }] : []).slice(0, 200);
      load(steps);
      move(Math.max(0, steps.findIndex(frame => stops.has(frame.line))));
      report(code[result.status] + ' · ' + steps.length + (result.status === 'failed' ? '\n' +
        output.replace(/^@omi:.*$/gm, '').trim().slice(-1024) : ''));
    } catch { if (!controller.signal.aborted) report(code.unavailable); }
    finally { active.current = null; setRunning(false); }
  }
  return <details className="code-trial code-trace">
    <summary>{copy.debug} · {files[0]!.name}</summary>
    <p>{supported ? copy.liveHint : copy.noLive}</p>
    <label>{copy.breaks}<input value={lines} placeholder="3, 7" maxLength={256} disabled={running && !frame}
      onChange={event => {
        const value = event.target.value;
        setMarkers(prev => withLines(prev, id, value));
      }} /></label>
    <small>{copy.toggleStop}</small>
    {supported && others.length > 0 && <p>{copy.otherStops} {others.map(item => item.file + ':' + item.line).join(', ')}</p>}
    {(markers.lines.size > 0 || rows.length > 0) && <button type="button" disabled={running && !frame}
      onClick={() => setMarkers({ ...newSession(), watch, exceptions: markers.exceptions })}>{copy.clearStops}</button>}
    {supported && <fieldset className="code-debug-options" disabled={running && !frame}>
      <label><input type="checkbox" disabled={running} checked={!!markers.exceptions}
        onChange={event => setMarkers({ ...markers, exceptions: event.target.checked })} />{calc.exception}</label>
      {rows.map((row, i) => {
        const target = candidates.find(file => file.id === row.id);
        if (!target) return null;
        const change = (patch: Partial<typeof row>) => update(rows.map((item, j) => i === j ? { ...item, ...patch } : item));
        return <div key={i}>
          <select aria-label={copy.stopFile} value={target.name} onChange={event => change({ id: candidates[event.target.selectedIndex]!.id })}>
            {candidates.map(file => <option key={file.id}>{file.name}</option>)}
          </select>
          <input aria-label={copy.stopLine} type="number" min={1} max={limits.get(target.name)} value={row.line || ''}
            onChange={event => change({ line: Number(event.target.value) })} />
          <input aria-label={calc.log} placeholder={calc.log} maxLength={192} value={row.log ?? ''}
            onChange={event => change({ log: event.target.value })} />
          <input aria-label={copy.condition} placeholder="x >= 2" maxLength={192} value={row.condition}
            onChange={event => change({ condition: event.target.value })} />
          <button type="button" aria-label={copy.removeStop} onClick={() => update(rows.filter(item => item !== row))}>×</button>
        </div>;
      })}
      <button type="button" disabled={rows.length >= 16}
        onClick={() => update([...rows, { id, line: 1, condition: '' }])}>{copy.addStop}</button>
      <label>{copy.watches}<input value={watch} placeholder="x, y" maxLength={512} onChange={event => {
        const value = event.target.value;
        setMarkers(prev => ({ ...prev, watch: value }));
      }} /></label>
      <small>{copy.watchHint} {calc.logHint}</small>
      {!config && <p role="alert">{copy.badStop}</p>}
    </fieldset>}
    {supported && !running && <button type="button" disabled={!config || busy || !source.trim()} onClick={start}>{copy.live}</button>}
    {live && <strong role="status">{frame ? copy.paused + ' · ' + frame.stack[0]!.line + ' · ' + frame.stack[0]!.file : code.running}</strong>}
    {!!logs.length && <section aria-label={calc.logs}><strong>{calc.logs}</strong><pre>{logs.join('\n')}</pre></section>}
    {frame && <>
      {frame.exception && <p>{frame.exception === '<failed>' ? calc.failed : calc.raised + ' · ' + frame.exception}</p>}
      {frame.exception !== '<failed>' && <>
      {frame.stack.length >= 32 && <p>{copy.depthLimit}</p>}
      <button type="button" disabled={!config} onClick={() => resume('into')}>{copy.single}</button>
      <button type="button" disabled={!config || frame.stack.length >= 32} onClick={() => resume('over')}>{copy.over}</button>
      <button type="button" disabled={!config || frame.stack.length < 2 || frame.stack.length >= 32}
        onClick={() => resume('out')}>{copy.out}</button>
      <button type="button" disabled={!config} onClick={() => {
        const state = view.current?.state;
        if (state) resume({ file: name, line: state.doc.lineAt(state.selection.main.head).number });
      }}>{copy.toCursor}</button>
      </>}
      <button type="button" disabled={!config} onClick={() => resume('continue')}>{copy.continueRun}</button>
    </>}
    {running ? <button type="button" onClick={() => active.current?.abort()}>{code.stop}</button> :
      <button type="button" disabled={busy} onClick={record}>{copy.record}</button>}
    {!live && <p>{copy.traceHint}</p>}
    {status && <pre role="status">{status}</pre>}
    {frame && <DebugStack previous={previous} point={frame} files={files} lang={lang} watches={config?.watches ?? []} jump={jump} />}
    {step && text !== undefined && <>
      {!live && <>
      <button type="button" disabled={!position} onClick={() => move(position - 1)}>{copy.back}</button>
      <button type="button" disabled={position + 1 >= frames.length} onClick={() => move(position + 1)}>{copy.forward}</button>
      <button type="button" disabled={next < 0} onClick={() => move(next)}>{copy.resume}</button>
      <div>{position + 1} / {frames.length}</div>
      </>}
      <button type="button" onClick={() => {
        const from = source.split('\n').slice(0, step.line - 1).reduce((n, line) => n + line.length + 1, 0);
        jump({ from, to: from + text.length });
      }}><code>{step.line} · {text}</code></button>
      <pre>{step.values}</pre>
    </>}
  </details>;
}
