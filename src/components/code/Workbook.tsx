import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref, type RefObject } from 'react';
import { isolateHistory } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import { computation } from '../../i18n/computation';
import { codeEditorCopy } from '../../i18n/codeEditor';
import { runLocalSource, type LocalOutcome, type ModuleCache } from './runtime/localRun';
import { canRun } from './runtime/protocol';
import type { ProjectFile } from './checks/project';
import { cells, delimiter, type Cell } from './cells';
import { notebookCopy, notebookToPython, pythonToNotebook, readNotebook } from './notebook';
import { saveExportBlob } from '../../services/exportFileDelivery';

export type CellCommands = { runHere: () => void };
export function Workbook({ lang, files, view, controls, busy, insert }: {
  lang: string; files: ProjectFile[]; view: RefObject<EditorView | null>; controls: Ref<CellCommands>;
  busy: boolean; insert?: (output: string) => void;
}) {
  const copy = computation(lang);
  const code = codeEditorCopy(lang);
  const entry = files[0]!;
  const { source, language } = entry;
  const list = useMemo(() => cells(source, language), [source, language]);
  const nb = notebookCopy(lang);
  const [imported, setImported] = useState<{ source: string; updated: string; count: number }>();
  const [nbError, setNbError] = useState(false);
  const notebookGeneration = useRef(0);
  const [replay, repeat] = useState(true);
  const [results, set] = useState(new Map<number, LocalOutcome>());
  const [running, mark] = useState<number>();
  const controller = useRef<AbortController | null>(null);
  const cache = useRef<ModuleCache>({ current: null });
  useLayoutEffect(() => {
    set(new Map());
    notebookGeneration.current++;
    setImported(undefined);
    setNbError(false);
    mark(undefined);
    return () => { controller.current?.abort(); controller.current = null; };
  }, [files, busy, replay]);
  function edit(cell?: Cell) {
    const editor = view.current;
    if (busy || !editor || editor.state.doc.toString() !== source) return;
    if (cell) editor.dispatch({ selection: { anchor: cell.start }, scrollIntoView: true });
    else {
      const insert = (source && !source.endsWith('\n') ? '\n' : '') + delimiter(language) + '\n';
      editor.dispatch({ changes: { from: source.length, insert }, selection: { anchor: source.length + insert.length },
        scrollIntoView: true, annotations: isolateHistory.of('full') });
    }
    editor.focus();
  }
  async function run(index?: number) {
    if (!canRun(language) || busy || !list || controller.current) return;
    const active = new AbortController();
    controller.current = active;
    if (index === undefined) set(new Map());
    try {
      for (const [i, cell] of list.entries()) {
        if (index !== undefined && i !== index || !source.slice(cell.start, cell.to).trim()) continue;
        mark(i);
        const cumulative = language === 'python' && replay;
        const text = source.slice(cumulative ? 0 : cell.from, cell.to);
        const project = [{ ...entry, source: text }, ...files.slice(1)];
        const result = await runLocalSource(language, text, active.signal, cache.current, undefined, project,
          false, false, cumulative ? cell.line - 1 : 0);
        if (active.signal.aborted) return;
        set(prev => new Map(prev).set(i, result));
        if (result.status !== 'done') break;
      }
    } catch { if (!active.signal.aborted) set(prev => new Map(prev).set(index ?? 0, { status: 'unavailable' })); }
    finally { if (controller.current === active) { controller.current = null; mark(undefined); } }
  }
  useImperativeHandle(controls, () => ({ runHere() {
    const pos = view.current?.state.selection.main.head;
    if (pos !== undefined && list) void run(list.findIndex((c, i) => pos < c.to || i === list.length - 1));
  } }));
  return <section className="code-local code-workbook" aria-label={copy.book}>
    <div><strong>{copy.book}</strong>
      <button type="button" disabled={busy || !list || list.length >= 50} onClick={() => edit()}>{copy.add}</button>
      {running !== undefined ? <button type="button" onClick={() => controller.current?.abort()}>{code.stop}</button> :
        <button type="button" disabled={busy || !list} onClick={() => run()}>{copy.all}</button>}
      <button type="button" disabled={!results.size || running !== undefined} onClick={() => set(new Map())}>{copy.clear}</button>
      {language === 'python' && <label><input type="checkbox" checked={replay} disabled={running !== undefined}
        onChange={event => repeat(event.target.checked)} />{copy.replay}</label>}
    </div>
    {language === 'python' && <fieldset disabled={busy || running !== undefined}>
      <legend>Jupyter</legend><p>{nb.help}</p>
      <label>{nb.import}<input type="file" accept=".ipynb,application/json" onChange={async event => {
        const file = event.target.files?.[0];
        const generation = ++notebookGeneration.current;
        event.target.value = '';
        setImported(undefined); setNbError(false);
        if (!file) return;
        try {
          if (file.size > 256 * 1024) throw Error('Notebook too large');
          const cells = readNotebook(await file.text());
          if (generation !== notebookGeneration.current || view.current?.state.doc.toString() !== source) return;
          setImported({ source, updated: notebookToPython(cells), count: cells.length });
        } catch { if (generation === notebookGeneration.current) setNbError(true); }
      }} /></label>
      {imported?.source === source && <><p>{nb.cells}: {imported.count}</p><pre>{imported.updated}</pre>
        <button type="button" onClick={() => {
          const editor = view.current;
          if (!editor || editor.state.doc.toString() !== imported.source) return;
          editor.dispatch({ changes: { from: 0, to: source.length, insert: imported.updated }, annotations: isolateHistory.of('full') });
          setImported(undefined);
        }}>{nb.apply}</button></>}
      <button type="button" onClick={async () => {
        try {
          const check = () => { if (view.current?.state.doc.toString() !== source) throw Error('Stale notebook'); };
          check();
          await saveExportBlob(new Blob([pythonToNotebook(source)], { type: 'application/x-ipynb+json' }), entry.name.replace(/\.pyw?$/i, '') + '.ipynb', check);
        } catch { setNbError(true); }
      }}>{nb.export}</button>
      {nbError && <p role="alert">{nb.error}</p>}
    </fieldset>}
    <p>{language === 'python' && replay ? copy.replayHint : copy.isolated} · {delimiter(language)} · Shift+Enter</p>
    {!list && <p role="alert">{copy.limit}</p>}
    {list?.map((cell, i) => {
      const result = results.get(i);
      return <article key={i}>
        <div><strong>{copy.cell} {i + 1} · {cell.label || source.slice(cell.start, cell.to).trim().split('\n')[0]?.slice(0, 70)}</strong>
          <button type="button" disabled={busy} onClick={() => edit(cell)}>{copy.edit} {i + 1}</button>
          <button type="button" disabled={busy || running !== undefined || !source.slice(cell.start, cell.to).trim()}
            onClick={() => run(i)}>{copy.run} {i + 1}</button>
          {running === i ? <span role="status">{code.running}</span> : result && <span>{code[result.status]}</span>}
        </div>
        {running !== i && result && 'output' in result && <><pre>{result.output}</pre>
          {insert && result.status === 'done' && !!result.output.trim() &&
            <button type="button" disabled={busy || running !== undefined} onClick={() => insert(result.output)}>{copy.insert}</button>}
        </>}
      </article>;
    })}
  </section>;
}
