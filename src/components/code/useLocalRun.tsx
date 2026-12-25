import { codeTools } from '../../i18n/codeTools';
import { runTools, compiledLanguages, type Toolchain } from './runtime/toolchain';
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { development } from '../../i18n/development';
import { Timer, ArrowRight, Play, Square, X } from 'lucide-react';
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
  tools?: Toolchain;
  measurements?: Result['measurements'];
  project?: Job['project'];
  inputs?: string[];
  imageId?: string;
  doc: Text;
  language: CodeLanguage;
  status: Status;
  output: string;
}

export function useLocalRun(
  doc: Text, draftLanguage: CodeLanguage, copy: ReturnType<typeof codeEditorCopy>,
  locale: string, insertOutput?: (output: CodeOutput, includeSource: boolean, refreshId?: string, linkSource?: boolean, inputs?: string[], imageId?: string) => void,
  destination?: CodeTarget, rerun = false, files?: SourceUnit[],
  review?: { label: string; open: (sources: SourceUnit[], output: string, inputs: string[]) => void },
  allowPublication = true, external?: Toolchain, openTools?: () => void,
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
  const native = !preview && compiledLanguages.includes(language);
  const tools = native ? external : undefined;
  const needsUpdate = !!tools && !tools.pairing.compilers.includes(language);
  const ready = !stale && (!preview || !!entry) && (canRun(language) || native) && length > 0;
  const active = useRef<AbortController | null>(null);
  const compiled = useRef<Pick<Job, 'language' | 'module'> | null>(null);
  const [last, setLast] = useState<Run | undefined>(() => destination?.reviewedRun && project &&
    destination.sourceId === entry?.id ? { ...destination.reviewedRun, status: 'done', doc, language, project } : undefined);
  const result = !stale && last?.doc === doc && last.language === language && last.project === project && last.tools === tools ? last : undefined;
  // Switching back to a previous language must not restore an aborted run.
  if (last && !result) setLast(undefined);
  const running = result?.status === 'preparing' || result?.status === 'running';

  useLayoutEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, [doc, language, project, stale, tools]);

  const dev = development(locale);
  const stats = result?.measurements;
  const publish = (status: Status, output = '', inputs?: string[], measurements?: Result['measurements'], imageId?: string) => setLast({ tools, measurements, doc, language, status, output, project, inputs, imageId });
  function stop() {
    active.current?.abort();
    active.current = null;
    publish('stopped');
  }

  async function run(measure = false) {
    if (!ready || active.current) return;
    if (native && (!tools || needsUpdate)) { openTools?.(); return; }
    if (length > maxSource) return publish('tooLarge');
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    publish('preparing');
    try {
      if (tools) publish('running');
      const result = tools ? await runTools(tools, language, signal)
        : canRun(language) ? await runLocalSource(language, entry?.source ?? doc.toString(), signal, compiled, () => publish('running'), project, false, false, 0, measure)
        : { status: 'unavailable' as const };
      if (!signal.aborted) publish(result.status, 'output' in result ? result.output : '', 'inputs' in result ? result.inputs : undefined,
        'measurements' in result ? result.measurements : undefined, 'imageId' in result ? result.imageId : undefined);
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
  const connect = native && !tools;
  const runText = needsUpdate ? codeTools(locale).update : connect ? codeTools(locale).setupRun : action;
  const title = stale ? copy.stale : needsUpdate ? codeTools(locale).rebuild : connect ? codeTools(locale).setup : canRun(language) || native
    ? (entry ? copy.projectRun + ' · ' + entry.name : action) + ' (Ctrl/⌘ + Enter)' : copy.supported;
  return {
    run,
    runLabel: ready && !running ? runText + (entry ? ' · ' + entry.name : '') : undefined,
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
      <div className="code-run-action" title={language === 'r' ? dev.r : title}>
        {canRun(language) && <button type="button" aria-label={dev.profile} title={dev.profile}
          disabled={!ready} onClick={() => void run(true)}><Timer size={16} aria-hidden="true" /></button>}
        <button type="button" className="code-run" aria-label={runText} disabled={!ready}
          onClick={() => void run()}><Play aria-hidden="true" size={16} />{runText}</button>
      </div>
    ),
    panel: result && (
      <section className="code-output" aria-label={copy.output} data-state={result.status}>
        <div>
          <strong>{copy.output}{entry && ' · ' + entry.name}</strong>
          <span role="status">{native && result.status === 'unavailable' ? codeTools(locale).error :
            native && result.status === 'timeout' ? codeTools(locale).timeout :
            native && result.status === 'tooLarge' ? codeTools(locale).invalid : copy[result.status]}</span>
          {!running && <button type="button" aria-label={copy.clearOutput} title={copy.clearOutput}
            onClick={() => setLast(undefined)}><X size={16} /></button>}
        </div>
        {language === 'r' && <small className="code-run-inputs">{dev.r}</small>}
        {stats && <details className="code-metrics" open>
          <summary>{dev.duration} · {stats.ms.toFixed(2)} ms · {dev.memory} · {(stats.bytes / 1048576).toFixed(2)} MiB</summary>
          <small>{dev.timing}</small>
          {!!stats.functions.length && <table><thead><tr><th>{dev.hot}</th><th>{dev.calls}</th><th>ms</th></tr></thead>
            <tbody>{stats.functions.map((row, i) => <tr key={i}><td>{row.name} · {row.file}:{row.line}</td>
              <td>{row.calls}</td><td>{row.ms.toFixed(2)}</td></tr>)}</tbody></table>}
          {stats.truncated && <small>…</small>}
        </details>}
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
              runText={!preview && allowPublication ? () => JSON.stringify([language, doc.toString(),
                project?.map(file => [file.name, file.language, file.source]), result.inputs ?? [], result.output, ...(result.imageId ? [result.imageId] : [])]) : undefined}
              insert={!preview && insertOutput ? (output, both, id, link) => insertOutput(output, both, id, link, result.inputs, result.imageId) : undefined}
              destination={preview ? undefined : destination} />
          : result.output && <pre tabIndex={0}>{result.output}</pre>}
      </section>
    ),
  };
}
