import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowRight, Play, Square, X } from 'lucide-react';
import type { Text } from '@codemirror/state';
import type { CodeTarget } from './useCodeEditor';
import { OutputView } from './OutputView';
import { entryFirst, type SourceUnit, type CodeLanguage, type CodeOutput } from '../../editor/codeDocument';
import type { codeEditorCopy } from '../../i18n/codeEditor';
import { fileIndex } from '../../model/codeFiles';
import { runLocalSource } from './runtime/localRun';
import { canRun, maxSource, type Job, type Result } from './runtime/protocol';

type Status = Result['status'] | 'preparing' | 'running' | 'unavailable' | 'stopped' | 'timeout' | 'tooLarge';
const subscribeNone = () => () => {};
const current = () => true;
interface Run {
  project?: Job['project'];
  inputs?: string[];
  doc: Text;
  language: CodeLanguage;
  status: Status;
  output: string;
}

export function useLocalRun(
  doc: Text, draftLanguage: CodeLanguage, copy: ReturnType<typeof codeEditorCopy>,
  locale: string, insertOutput?: (output: CodeOutput, includeSource: boolean, refreshId?: string, linkSource?: boolean, inputs?: string[]) => void,
  destination?: CodeTarget, rerun = false, files?: SourceUnit[],
  review?: { label: string; open: (sources: SourceUnit[], output: string, inputs: string[]) => void },
) {
  // Keep the draft first for editing and result links. Only the worker snapshot
  // is reordered. Choose by block ID so a rename cannot redirect a run.
  const [entryId, chooseEntry] = useState(destination?.newSource?.entryId ?? '');
  const project = useMemo(() => files && entryId ? entryFirst(files, entryId) : files, [files, entryId]);
  const entry = project?.[0];
  const preview = !!entryId;
  const language = entry?.language ?? draftLanguage;
  const length = entry?.source.length ?? doc.length;
  const workspace = destination?.workspace;
  const stale = !useSyncExternalStore(workspace?.subscribe ?? subscribeNone, workspace?.current ?? current);
  const ready = !stale && (!preview || !!entry) && canRun(language) && length > 0;
  const active = useRef<AbortController | null>(null);
  const compiled = useRef<Pick<Job, 'language' | 'module'> | null>(null);
  const [last, setLast] = useState<Run | undefined>(() => destination?.reviewedRun && project &&
    destination.sourceId === entry?.id ? { ...destination.reviewedRun, status: 'done', doc, language, project } : undefined);
  const result = !stale && last?.doc === doc && last.language === language && last.project === project ? last : undefined;
  // Switching back to a previous language must not restore an aborted run.
  if (last && !result) setLast(undefined);
  const running = result?.status === 'preparing' || result?.status === 'running';

  useLayoutEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, [doc, language, project, stale]);

  const publish = (status: Status, output = '', inputs?: string[]) => setLast({ doc, language, status, output, project, inputs });
  function stop() {
    active.current?.abort();
    active.current = null;
    publish('stopped');
  }

  async function run() {
    if (!ready || active.current) return;
    if (length > maxSource) return publish('tooLarge');
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    publish('preparing');
    try {
      const result = await runLocalSource(language, entry?.source ?? doc.toString(), signal, compiled, () => publish('running'), project);
      if (!signal.aborted) publish(result.status, 'output' in result ? result.output : '', 'inputs' in result ? result.inputs : undefined);
    } catch {
      if (!signal.aborted) publish('unavailable');
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  const options = useMemo(() => files?.filter((file, i) => i > 0 && canRun(file.language)), [files]);
  const usesDraft = useMemo(() => {
    if (!preview || !project || !files || !result?.inputs) return false;
    const index = fileIndex(project);
    const resolve = language === 'javascript' || language === 'typescript' ? index.script : language === 'python' ? index.python : index.lookup;
    return result.inputs.some(key => {
      const match = resolve(key);
      return match.length === 1 && project[match[0]!] === files[0];
    });
  }, [files, language, preview, project, result]);
  const transfer = preview && usesDraft && result?.status === 'done' && result.output.trim() &&
    result.inputs && project && review && { project, review, output: result.output, inputs: result.inputs };
  const action = rerun && !preview ? copy.rerun : copy.run;
  const title = stale ? copy.stale : canRun(language)
    ? (entry ? copy.projectRun + ' · ' + entry.name : action) + ' (Ctrl/⌘ + Enter)' : copy.supported;
  return {
    run,
    runLabel: ready && !running ? action + (entry ? ' · ' + entry.name : '') : undefined,
    entryId,
    selectEntry: !stale && !running ? (id: string) => {
      if (!workspace?.current()) return;
      if (files?.[0]?.id === id) chooseEntry('');
      else if (options?.some(file => file.id === id)) chooseEntry(id);
    } : undefined,
    resetEntry: () => chooseEntry(''),
    preview,
    selector: files && !!options?.length && <label className="code-entry">
      {copy.entry}
      <select aria-label={copy.entry} disabled={stale} value={entryId} title={entry?.name}
        onChange={event => chooseEntry(event.target.value)}>
        <option value="">{copy.currentFile} · {files[0]!.name}</option>
        {options.map(file => <option key={file.id} value={file.id}>{file.name}</option>)}
      </select>
    </label>,
    clear: () => setLast(undefined),
    control: running ? (
      <button type="button" className="code-stop" aria-label={copy.stop} title={copy.stop} onClick={stop}>
        <Square aria-hidden="true" size={16} />{copy.stop}
      </button>
    ) : (
      <div className="code-run-action" title={title}>
        <button type="button" className="code-run" aria-label={action} disabled={!ready}
          onClick={() => void run()}><Play aria-hidden="true" size={16} />{action}</button>
      </div>
    ),
    panel: result && (
      <section className="code-output" aria-label={copy.output} data-state={result.status}>
        <div>
          <strong>{copy.output}{entry && ' · ' + entry.name}</strong>
          <span role="status">{copy[result.status]}</span>
          {!running && <button type="button" aria-label={copy.clearOutput} title={copy.clearOutput}
            onClick={() => setLast(undefined)}><X size={16} /></button>}
        </div>
        {preview && result.status === 'done' && <small className="code-run-preview">
          <span>{usesDraft ? copy.included : copy.unused} {transfer ? copy.reviewHint : copy.previewRun}</span>
          {transfer && <button type="button" disabled={!insertOutput} onClick={() =>
            transfer.review.open(transfer.project, transfer.output, transfer.inputs)}>
            {transfer.review.label}
            <ArrowRight size={15} aria-hidden="true" />
          </button>}
        </small>}
        {!!result.inputs?.length && <small className="code-run-inputs">{copy.runInputs} · {result.inputs.join(', ')}</small>}
        {result.status === 'done' && result.output.trim()
          ? <OutputView output={result.output} language={language} locale={locale} copy={copy}
              insert={!preview && insertOutput ? (output, both, id, link) => insertOutput(output, both, id, link, result.inputs) : undefined}
              destination={preview ? undefined : destination} />
          : result.output && <pre tabIndex={0}>{result.output}</pre>}
      </section>
    ),
  };
}
