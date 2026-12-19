import { ResultAttribution } from './ResultHistory';
import { readResultHistory } from '../../model/resultHistory';
import { useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ApplyOutcome } from './sharedResults';
import { useStudioStore } from '../../app/useStudioStore';
import { codeEditorCopy } from '../../i18n/codeEditor';
import { publicationResultsCopy } from '../../i18n/publicationResults';
import { getVisualElementsCopy } from '../../i18n/visualElements';
import { checkResults, eligible, previewResults, type CheckedResult, type Proposal } from './publicationResults';
import { description, dimensions } from './ResultLinks';
import { runLocalSource, type ModuleCache } from './runtime/localRun';
import './PublicationResultsDialog.css';

interface Review {
  locale: string;
  results: CheckedResult[];
  valid: () => boolean;
  editable: () => boolean;
  shared: boolean;
  commit: (proposals: Proposal[]) => Promise<ApplyOutcome>;
  restartAfterUpdate: boolean;
}

export function reviewPublicationResults(review: Review) {
  return new Promise<boolean>((resolve, reject) => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host, { onUncaughtError: error => { close(); reject(error); } });
    function close() {
      queueMicrotask(() => { root.unmount(); host.remove(); });
    }
    root.render(<ResultsDialog {...review} finish={allow => { close(); resolve(allow); }} />);
  });
}

function ResultsDialog({ locale, results, valid, editable, shared, commit, restartAfterUpdate, finish }: Review & {
  finish: (allow: boolean) => void;
}) {
  const copy = publicationResultsCopy(locale);
  const code = codeEditorCopy(locale);
  const visual = getVisualElementsCopy(locale);
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | null>(null);
  const pending = results.filter(item => item.status !== 'current');
  const [selected, setSelected] = useState(() => new Set(pending.filter(item => item.status === 'outdated' && eligible(item))));
  const [progress, setProgress] = useState('');
  const [proposals, setProposals] = useState<Proposal[]>();
  const [message, setMessage] = useState('');
  const [canEdit] = useState(editable);
  const [applying, setApplying] = useState(false);
  const failed = proposals?.some(entry => 'error' in entry);
  const plans = new Map(proposals?.map(entry => [entry.item, entry]));

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { active.current?.abort(); element.close(); };
  }, []);

  function stop() {
    active.current?.abort();
    active.current = null;
    setProgress('');
  }

  async function run() {
    if (active.current || !selected.size) return;
    if (!editable() || !valid()) return setMessage(copy.changed);
    const controller = new AbortController();
    active.current = controller;
    const cache: ModuleCache = { current: null };
    try {
      const next = await previewResults([...selected], controller.signal,
        (language, text, project) => {
          if (!editable() || !valid()) throw new Error('Review expired');
          return runLocalSource(language, text, controller.signal, cache, undefined, project);
        },
        (done, total) => setProgress(copy.progress + ' ' + (done + 1) + ' / ' + total));
      if (!controller.signal.aborted) {
        if (!editable() || !valid()) setMessage(copy.changed);
        else setProposals(next);
      }
    } catch {
      if (!controller.signal.aborted) setMessage(editable() && valid() ? copy.failed : copy.changed);
    } finally {
      if (active.current === controller) stop();
    }
  }

  async function apply() {
    if (applying || !proposals || failed || !valid() || !editable()) return setMessage(copy.changed);
    setApplying(true);
    try {
      const outcome = await commit(proposals);
      if (outcome !== 'applied') return setMessage(copy[outcome]);
    } catch {
      return setMessage(shared ? copy.unconfirmed : copy.changed);
    } finally { setApplying(false); }
    const { manuscript } = useStudioStore.getState();
    const remaining = checkResults(manuscript.sections, manuscript.documentStructure?.kind === 'project').some(item => item.status !== 'current');
    if (remaining || restartAfterUpdate) return setMessage(remaining ? copy.remaining : copy.retry);
    finish(true);
  }

  return <dialog ref={dialog} className="omi-publication-results" aria-label={copy.title}
    onCancel={event => { event.preventDefault(); if (!applying) { stop(); finish(false); } }}>
    <header>
      <h2>{copy.title}</h2>
      <p>{copy.checked} ({results.length}) · {copy.current} ({results.length - pending.length}) · {code.outdated} ({pending.filter(item => item.status === 'outdated').length})</p>
    </header>
    {applying ? <p role="status">{copy.synchronizing}</p> : message ? <p role="status">{message}</p> : <>
      <p>{!canEdit ? copy.restricted : proposals ? copy.warning : copy.about}</p>
      {shared && canEdit && <p>{copy.shared}</p>}
      <ol>
        {pending.map((item, index) => {
          const plan = plans.get(item);
          const title = visual[item.data.kind] + ' — ' + description(item.data);
          const source = item.source;
          const change = readResultHistory(item.data)?.current;
          return <li key={index}>
            <label>
              <input type="checkbox" checked={selected.has(item) && canEdit}
                disabled={!canEdit || !eligible(item) || !!progress || !!proposals}
                onChange={event => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(item);
                  else next.delete(item);
                  setSelected(next);
                }} />
              <strong>{index + 1}. {title}</strong>
            </label>
            <div>{item.section && item.section + ' · '}{item.status !== 'current' && code[item.status]}
              {source && !eligible(item) && ' · ' + copy.unsupported}</div>
            {change && <small><ResultAttribution change={change} locale={locale} /></small>}
            {source && <details>
              <summary>{copy.source} · {source.project ? source.name : source.language}</summary>
              <pre>{source.text}</pre>
              {source.project?.slice(1).map(file => <details key={file.id}>
                <summary>{file.name}</summary><pre>{file.source}</pre>
              </details>)}
            </details>}
            {plan && ('error' in plan ? <p role="alert">{plan.error === 'noData' ? copy.noData : code[plan.error]}</p> :
              <details open>
                <summary>{copy.preview} · {copy.ready} · {dimensions(item.data)} → {dimensions(plan.next)}</summary>
                <div className="omi-result-preview"><table><tbody>
                  {plan.next.cells.slice(0, 30).map((row, i) => <tr key={i}>
                    {row.slice(0, 12).map((cell, j) => <td key={j} data-changed={cell !== item.data.cells[i]?.[j]}>{cell}</td>)}
                  </tr>)}
                </tbody></table></div>
                {(plan.next.cells.length > 30 || plan.next.cells[0]!.length > 12) && <small>{code.previewLimit}</small>}
              </details>)}
          </li>;
        })}
      </ol>
      {progress && <p role="status">{progress}</p>}
      {failed && <p role="alert">{copy.failed}</p>}
    </>}
    {!applying && <footer>
      <button type="button" onClick={() => { stop(); finish(false); }}>{message ? code.close : copy.cancel}</button>
      {!message && (progress ? <button type="button" onClick={stop}>{copy.stop}</button> :
        proposals ? <>
          <button type="button" onClick={() => setProposals(undefined)}>{copy.back}</button>
          <button type="button" className="primary" disabled={failed} onClick={apply}>{copy.apply} ({proposals.length})</button>
        </> : <>
          <button type="button" onClick={() => valid() ? finish(true) : setMessage(copy.changed)}>{copy.skip}</button>
          {canEdit && <button type="button" className="primary" disabled={!selected.size}
            onClick={() => void run()}>{copy.choose} ({new Set([...selected].map(item => item.source?.id)).size})</button>}
        </>)}
    </footer>}
  </dialog>;
}
