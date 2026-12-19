import { useLayoutEffect, useRef, useState } from 'react';
import { projectTools } from '../../../i18n/projectTools';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { runLocalSource } from '../runtime/localRun';
import { canRun } from '../runtime/protocol';
import type { ProjectFile } from './project';

export function TracePanel({ files, lang, busy, jump }: {
  files: ProjectFile[]; lang: string; busy: boolean; jump: (pos: { from: number; to: number }) => void;
}) {
  const copy = projectTools(lang);
  const code = codeEditorCopy(lang);
  const { language, source } = files[0]!;
  const [lines, mark] = useState('');
  const [position, move] = useState(0);
  const [frames, load] = useState<{ line: number; values: string }[]>([]);
  const [status, report] = useState('');
  const [running, setRunning] = useState(false);
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), []);
  if (!canRun(language) || language === 'sql') return null;
  const stops = new Set(lines.split(/[,\s]+/).map(Number));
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
    <p>{copy.traceHint}</p>
    <label>{copy.breaks}<input value={lines} placeholder="3, 7" maxLength={256} disabled={running}
      onChange={event => mark(event.target.value)} /></label>
    {running ? <button type="button" onClick={() => active.current?.abort()}>{code.stop}</button> :
      <button type="button" disabled={busy} onClick={record}>{copy.record}</button>}
    {status && <pre role="status">{status}</pre>}
    {step && text !== undefined && <>
      <button type="button" disabled={!position} onClick={() => move(position - 1)}>{copy.back}</button>
      <button type="button" disabled={position + 1 >= frames.length} onClick={() => move(position + 1)}>{copy.forward}</button>
      <button type="button" disabled={next < 0} onClick={() => move(next)}>{copy.resume}</button>
      <div>{position + 1} / {frames.length}</div>
      <button type="button" onClick={() => {
        const from = source.split('\n').slice(0, step.line - 1).reduce((n, line) => n + line.length + 1, 0);
        jump({ from, to: from + text.length });
      }}><code>{step.line} · {text}</code></button>
      <pre>{step.values}</pre>
    </>}
  </details>;
}
