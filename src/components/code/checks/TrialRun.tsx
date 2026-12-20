import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { useStudioStore } from '../../../app/useStudioStore';
import { entryFirst, previewResultStatus, projectFiles, sourceDigest, type SourceUnit } from '../../../editor/codeDocument';
import { projectTools } from '../../../i18n/projectTools';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { publicationResultsCopy } from '../../../i18n/publicationResults';
import { fileIndex } from '../../../model/codeFiles';
import { description } from '../ResultLinks';
import { proposeResults, type Proposal } from '../publicationResults';
import { runLocalSource, type LocalOutcome, type ModuleCache } from '../runtime/localRun';
import { canRun } from '../runtime/protocol';
import { dependencyImpact } from './dependencyImpact';
import type { Review } from './projectReview';
import type { ProjectReport } from './project';

const Comparison = lazy(() => import('../ResultComparison'));
type Trial = { file: SourceUnit; outcome: LocalOutcome; proposals: Proposal[] };
type Props = { files: SourceUnit[]; reports: ProjectReport; review: Review; lang: string };

export function TrialRun(props: Props) {
  const [open, toggle] = useState(false);
  return <details className="code-trial" onToggle={event => toggle(event.currentTarget.open)}>
    <summary>{projectTools(props.lang).batch}</summary>
    {open && <Programs {...props} />}
  </details>;
}

function Programs({ files, reports, review, lang }: Props) {
  const copy = projectTools(lang);
  const code = codeEditorCopy(lang);
  const pub = publicationResultsCopy(lang);
  const manuscriptId = useStudioStore(state => state.manuscript.id);
  const { workspace, targets = [] } = review;
  const [choices] = useState(() => {
    const index = fileIndex(files);
    const graph = dependencyImpact(reports);
    const linked = new Set(targets.map(item => item.data.sourceCodeBlockId));
    const rows = workspace ? previewResultStatus(projectFiles(workspace.doc), files, targets) : [];
    const changed = new Set(rows.filter(row => row.before !== row.after).map(row => row.data.sourceCodeBlockId));
    const options = files.flatMap((file, i) => {
      if (!canRun(file.language) || !file.source.trim() || index.lookup(file.name).length !== 1) return [];
      const affected = changed.has(file.id) || ((!i || graph.dependsOnDraft(i)) &&
        (linked.has(file.id) || !graph.inbound[i]!.length));
      return [{ file, affected }];
    });
    return { options, rows };
  });
  const defaults = () => new Set(choices.options.filter(c => c.affected).map(c => c.file.id));
  const [selected, select] = useState(defaults);
  const [trials, show] = useState<Trial[]>([]);
  const [failed, fail] = useState(false);
  const [progress, update] = useState('');
  const [comparison, compare] = useState<Proposal>();
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), []);
  function stop() {
    active.current?.abort();
    active.current = null;
    update('');
    show([]);
  }
  async function run() {
    if (active.current || !workspace?.current()) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    const cache: ModuleCache = { current: null };
    show([]);
    fail(false);
    let count = 0;
    try {
      for (const { file } of choices.options) {
        if (!selected.has(file.id) || !canRun(file.language)) continue;
        if (!workspace.current() || signal.aborted) return;
        update(pub.progress + ' ' + (++count) + ' / ' + selected.size + ' · ' + file.name);
        const project = entryFirst(files, file.id)!;
        const outcome = await runLocalSource(file.language, file.source, signal, cache, undefined, project);
        if (!workspace.current() || signal.aborted) return;
        const source = { ...file, text: file.source, digest: sourceDigest(file.language, file.source), project };
        const items = choices.rows.filter(t => t.data.sourceCodeBlockId === file.id)
          .map(({ id, data, after }) => ({ id, data, source, section: '', status: after }));
        const proposals = proposeResults(items, source, outcome);
        if (!signal.aborted) show(previous => [...previous, { file, outcome, proposals }]);
      }
    } catch {
      if (!signal.aborted) fail(true);
    } finally {
      if (active.current === controller) { active.current = null; update(''); }
    }
  }
  return <>
    <p>{copy.hint}</p>
    <fieldset disabled={!!progress || review.busy} onChange={() => show([])}>
      <button type="button" onClick={() => { select(defaults()); show([]); }}>{copy.affected}</button>
      <button type="button" onClick={() => { select(new Set()); show([]); }}>{copy.none}</button>
      {choices.options.map(({ file }) => <label key={file.id}>
        <input type="checkbox" checked={selected.has(file.id)} onChange={event => {
          const next = new Set(selected);
          if (event.target.checked) next.add(file.id); else next.delete(file.id);
          select(next);
        }} />{file.name}
      </label>)}
      <button type="button" disabled={!selected.size} onClick={run}>{copy.run} ({selected.size})</button>
    </fieldset>
    {failed && <p role="alert">{code.unavailable}</p>}
    {progress && <><span role="status">{progress}</span><button type="button" onClick={stop}>{code.stop}</button></>}
    {trials.map(({ file, outcome, proposals }) => <article key={file.id}>
      <strong>{file.name} · {code[outcome.status]}</strong>
      {proposals.map(plan => <div key={plan.item.id}>{description(plan.item.data)}
        {'error' in plan ? <p>{plan.error === 'noData' ? pub.noData : code[plan.error]}</p> :
          <button type="button" onClick={() => compare(plan)}>{copy.compare}</button>}
      </div>)}
      {'output' in outcome && <details><summary>{code.output}</summary><pre>{outcome.output}</pre></details>}
    </article>)}
    {comparison && 'next' in comparison && <Suspense fallback={null}><Comparison
      manuscriptId={manuscriptId} blockId={comparison.item.id} locale={lang} data={comparison.next}
      version={comparison.item.data} previousInfo={comparison.item.source?.name} currentInfo={copy.batch} onClose={() => compare(undefined)} />
    </Suspense>}
  </>;
}
