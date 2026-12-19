import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { projectTools } from '../../../i18n/projectTools';
import { runLocalSource, type LocalOutcome, type ModuleCache } from '../runtime/localRun';
import { canRun } from '../runtime/protocol';
import { caseFiles, matchesOutput, readCases, type ProjectCase } from './projectCases';
import type { ProjectFile } from './project';

type Row = { test: ProjectCase; outcome: LocalOutcome; pass: boolean };
export function ProjectTests({ files, lang, busy }: { files: ProjectFile[]; lang: string; busy: boolean }) {
  const copy = projectTools(lang);
  const code = codeEditorCopy(lang);
  const { cases, invalid } = useMemo(() => readCases(files), [files]);
  const [results, show] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), []);
  async function run() {
    if (active.current || busy) return;
    const cache: ModuleCache = { current: null };
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    show([]);
    setRunning(true);
    try {
      for (const test of cases) {
        const project = caseFiles(files, test);
        const { language, source } = project[0]!;
        if (!canRun(language)) continue;
        const outcome: LocalOutcome = await runLocalSource(language, source, signal, cache, undefined, project)
          .catch(() => ({ status: 'unavailable' as const }));
        if (signal.aborted) return;
        const pass = outcome.status === 'done' && matchesOutput(outcome.output, test.expected);
        show(rows => [...rows, { test, outcome, pass }]);
      }
    } finally {
      if (active.current === controller) { active.current = null; setRunning(false); }
    }
  }
  return <details className="code-trial code-tests">
    <summary>{copy.tests} ({cases.length})</summary>
    <p>{copy.example}</p>
    <pre>{JSON.stringify([{ name: 'sum', entry: files.find(f => canRun(f.language))?.name ?? 'main.js', expected: '42' }])}</pre>
    {invalid.map((name, i) => <p role="alert" key={i}>{copy.invalid} · {name}</p>)}
    {running ? <button type="button" onClick={() => active.current?.abort()}>{code.stop}</button> :
      <button type="button" disabled={busy || !cases.length || !!invalid.length} onClick={run}>{copy.runTests}</button>}
    {!!results.length && <span role="status">{copy.pass} · {results.filter(r => r.pass).length} / {cases.length}</span>}
    {results.map(({ test, outcome, pass }, i) => <article key={i}>
      <strong>{test.name} · {pass ? copy.pass : copy.fail}</strong>
      {!pass && <><pre>{copy.expected} · {test.expected}</pre><pre>{code[outcome.status]} · {'output' in outcome && outcome.output}</pre></>}
    </article>)}
  </details>;
}
