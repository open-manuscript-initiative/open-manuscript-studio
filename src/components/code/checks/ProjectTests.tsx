import { development } from '../../../i18n/development';
import { CoveragePanel } from './CoveragePanel';
import type { EditorView } from '@codemirror/view';
import { useLayoutEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { checkCopy } from '../../../i18n/codeChecks';
import { projectTools } from '../../../i18n/projectTools';
import { runLocalSource, type LocalOutcome, type ModuleCache } from '../runtime/localRun';
import { canRun } from '../runtime/protocol';
import { changedTests, affectedTests, caseFiles, firstDifference, readCases, testLocation, type ProjectCase } from './projectCases';
import type { LinkRange, ProjectFile, ProjectReport } from './project';

export type TestHistory = {
  failures: [Set<string>, Dispatch<SetStateAction<Set<string>>>];
  watch: [ProjectFile[] | undefined, Dispatch<SetStateAction<ProjectFile[] | undefined>>];
};
type Props = {
  view: RefObject<EditorView | null>;
  files: ProjectFile[]; reports: ProjectReport; lang: string; busy: boolean;
  ready: boolean; history: TestHistory; go: (file: number, pos: LinkRange) => void;
};
type Row = { test: ProjectCase; outcome: LocalOutcome; pass: boolean; diff?: ReturnType<typeof firstDifference> };
const keys = (cases: ProjectCase[]) => new Set(cases.map(test => test.key));

export function ProjectTests({ files, reports, lang, busy, ready, history, go, view }: Props) {
  const copy = projectTools(lang);
  const code = codeEditorCopy(lang);
  const { cases, invalid } = useMemo(() => readCases(files), [files]);
  const affected = useMemo(() => affectedTests(cases, reports), [cases, reports]);
  const [failed, remember] = history.failures;
  const [baseline, watch] = history.watch;
  const dev = development(lang);
  const automatic = useMemo(() => baseline && ready && !affected.incomplete && !invalid.length
    ? changedTests(baseline, files, cases, reports) : [], [baseline, ready, affected.incomplete, invalid, files, cases, reports]);
  const previous = cases.filter(test => failed.has(test.key));
  const [selection, select] = useState(() => keys(cases));
  const selected = cases.filter(test => selection.has(test.key));
  const [measure, toggle] = useState(false);
  const [measured, measuredRun] = useState(false);
  const [results, show] = useState<Row[]>([]);
  const [total, count] = useState(0);
  const [running, setRunning] = useState('');
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), []);
  const locked = busy || !!running;
  const blocked = locked || !!invalid.length;
  const planned = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    planned.current = () => {
      if (active.current || blocked || !automatic.length) return;
      select(keys(automatic));
      void run(automatic, true);
    };
  });
  // Project checks unmount this panel as soon as the draft changes. Cancel
  // both the debounce and any active guest, keeping the last completed base.
  useLayoutEffect(() => {
    if (!automatic.length || locked) return;
    const timer = setTimeout(() => planned.current(), 650);
    return () => clearTimeout(timer);
  }, [automatic, locked]);
  async function run(batch: ProjectCase[], watched = false) {
    if (active.current || blocked || !batch.length) return;
    const cache: ModuleCache = { current: null };
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    show([]);
    count(batch.length);
    measuredRun(measure);
    try {
      for (const test of batch) {
        setRunning(test.name);
        const project = caseFiles(files, test);
        const { language, source } = project[0]!;
        if (!canRun(language)) break;
        const outcome: LocalOutcome = await runLocalSource(language, source, signal, cache, undefined, project, false, measure)
          .catch(() => ({ status: 'unavailable' as const }));
        if (signal.aborted) return;
        const diff = outcome.status === 'done' ? firstDifference(test.expected, outcome.output) : undefined;
        const pass = outcome.status === 'done' && !diff;
        show(rows => [...rows, { test, outcome, pass, diff }]);
        remember(last => {
          const next = keys(cases.filter(item => last.has(item.key)));
          if (pass) next.delete(test.key);
          else next.add(test.key);
          return next;
        });
      }
      if (watched && !signal.aborted) watch(files);
    } finally {
      if (active.current === controller) { active.current = null; setRunning(''); }
    }
  }
  function links(test: ProjectCase) {
    return <>
      <button type="button" disabled={locked} onClick={() =>
        go(test.suite, testLocation(files[test.suite]!.source, test.position))}>{copy.definition}</button>
      <button type="button" disabled={locked} onClick={() =>
        go(test.entry, { from: 0, to: 0 })}>{copy.openEntry} · {files[test.entry]!.name}</button>
    </>;
  }
  const passed = results.filter(row => row.pass).length;
  return <details className="code-trial code-tests" open={baseline ? true : undefined}>
    <summary>{copy.tests} ({cases.length})</summary>
    {(!!cases.length || baseline) && <label><input type="checkbox" checked={!!baseline}
      disabled={!baseline && (locked || !ready || !!invalid.length || affected.incomplete)}
      onChange={event => {
        if (!event.target.checked) {
          active.current?.abort();
          watch(undefined);
        } else watch(files);
      }} />{dev.watchTests}</label>}
    {baseline && <p>{!ready || invalid.length || affected.incomplete ? dev.watchPaused :
      automatic.length && !running ? dev.watchWaiting + ' · ' + automatic.length : dev.watchHint}</p>}
    {!cases.length && <><p>{copy.example}</p>
      <pre>{JSON.stringify([{ name: 'sum', entry: files.find(f => canRun(f.language))?.name ?? 'main.js', expected: '42' }])}</pre></>}
    {invalid.map((name, i) => {
      const index = files.findIndex(file => file.name === name);
      const unique = index >= 0 && !files.some((file, j) => j !== index && file.name.normalize() === name.normalize());
      return <p role="alert" key={i}>{copy.invalid} · {name}
        {unique && <button type="button" disabled={locked} onClick={() =>
          go(index, { from: 0, to: 0 })}>{copy.definition}</button>}
      </p>;
    })}
    {!!cases.length && <>
      <div>
        <button type="button" disabled={locked} onClick={() => select(keys(cases))}>{copy.allTests}</button>
        <button type="button" disabled={locked} onClick={() => select(new Set())}>{copy.none}</button>
        <button type="button" disabled={locked} onClick={() => select(keys(affected.tests))}>
          {copy.affectedTests} ({affected.tests.length}) · {files[0]!.name}</button>
        <button type="button" disabled={locked || !previous.length} onClick={() => select(keys(previous))}>
          {copy.failedTests} ({previous.length})</button>
      </div>
      {affected.incomplete && <p className="code-check-warning">{checkCopy(lang).impactPartial}</p>}
      <label><input type="checkbox" checked={measure} disabled={locked} onChange={event => {
        toggle(event.target.checked); measuredRun(false);
      }} />{copy.measure}</label>
      {measure && <p>{copy.coverageHint}</p>}
      <fieldset disabled={locked}>
        <legend>{copy.selected} · {selected.length} / {cases.length}</legend>
        {cases.map(test => <div key={test.key} className="code-test-case">
          <label><input type="checkbox" checked={selection.has(test.key)} onChange={event => {
            const next = new Set(selection);
            if (event.target.checked) next.add(test.key);
            else next.delete(test.key);
            select(next);
          }} />{test.name}</label>
          <button type="button" disabled={blocked} onClick={() => run([test])}>{copy.runOne}</button>
          {links(test)}
        </div>)}
      </fieldset>
    </>}
    {running ? <button type="button" onClick={() => {
      active.current?.abort();
      if (baseline) watch(undefined);
    }}>{code.stop}</button> :
      <button type="button" disabled={blocked || !selected.length} onClick={() => run(selected)}>{copy.runTests}</button>}
    {total > 0 && <span role="status">
      {running ? copy.running + ' · ' + running : results.length === total ? copy.finished : copy.stopped}
      {' · '}{results.length} / {total} · {copy.pass} {passed} · {copy.fail} {results.length - passed}
    </span>}
    {measured && !running && <CoveragePanel files={files} lang={lang} results={results}
      view={view} go={go} locked={locked} incomplete={total !== results.length || results.some(r => r.outcome.status !== 'done')} />}
    {results.map(({ test, outcome, pass, diff }) => <article key={test.key}>
      <strong className={pass ? undefined : 'code-check-error'}>{test.name} · {pass ? copy.pass : copy.fail}</strong>
      {!pass && <>
        {diff && <p>{copy.difference} · {diff.line}, {diff.column} · <mark>{diff.expected}</mark> → <mark>{diff.actual}</mark></p>}
        <pre>{copy.expected} · {test.expected}</pre><pre>{code[outcome.status]} · {'output' in outcome && outcome.output}</pre>
        {links(test)}
      </>}
    </article>)}
  </details>;
}
