import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Play, Square, X } from 'lucide-react';
import type { Text } from '@codemirror/state';
import type { CodeTarget } from './useCodeEditor';
import { OutputView } from './OutputView';
import type { CodeLanguage, CodeOutput } from '../../editor/codeDocument';
import type { codeEditorCopy } from '../../i18n/codeEditor';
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
  doc: Text, language: CodeLanguage, copy: ReturnType<typeof codeEditorCopy>,
  locale: string, insertOutput?: (output: CodeOutput, includeSource: boolean, refreshId?: string, linkSource?: boolean, inputs?: string[]) => void,
  destination?: CodeTarget, rerun = false, project?: Job['project'],
) {
  const workspace = destination?.workspace;
  const stale = !useSyncExternalStore(workspace?.subscribe ?? subscribeNone, workspace?.current ?? current);
  const active = useRef<AbortController | null>(null);
  const compiled = useRef<Pick<Job, 'language' | 'module'> | null>(null);
  const [last, setLast] = useState<Run>();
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
    if (stale || !canRun(language) || !doc.length || active.current) return;
    if (doc.length > maxSource) return publish('tooLarge');
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    publish('preparing');
    try {
      const result = await runLocalSource(language, doc.toString(), signal, compiled, () => publish('running'), project);
      if (!signal.aborted) publish(result.status, 'output' in result ? result.output : '', 'inputs' in result ? result.inputs : undefined);
    } catch {
      if (!signal.aborted) publish('unavailable');
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  const action = rerun ? copy.rerun : copy.run;
  const title = stale ? copy.stale : canRun(language)
    ? (project ? copy.projectRun + ' · ' + project[0]!.name : action) + ' (Ctrl/⌘ + Enter)' : copy.supported;
  return {
    run,
    clear: () => setLast(undefined),
    control: running ? (
      <button type="button" className="code-stop" aria-label={copy.stop} title={copy.stop} onClick={stop}>
        <Square aria-hidden="true" size={16} />{copy.stop}
      </button>
    ) : (
      <div className="code-run-action" title={title}>
        <button type="button" className="code-run" aria-label={action} disabled={stale || !canRun(language) || !doc.length}
          onClick={() => void run()}><Play aria-hidden="true" size={16} />{action}</button>
      </div>
    ),
    panel: result && (
      <section className="code-output" aria-label={copy.output} data-state={result.status}>
        <div>
          <strong>{copy.output}{project && ' · ' + project[0]!.name}</strong>
          <span role="status">{copy[result.status]}</span>
          {!running && <button type="button" aria-label={copy.clearOutput} title={copy.clearOutput}
            onClick={() => setLast(undefined)}><X size={16} /></button>}
        </div>
        {!!result.inputs?.length && <small className="code-run-inputs">{copy.runInputs} · {result.inputs.join(', ')}</small>}
        {result.status === 'done' && result.output.trim()
          ? <OutputView output={result.output} language={language} locale={locale} copy={copy}
              insert={insertOutput && ((output, both, id, link) => insertOutput(output, both, id, link, result.inputs))} destination={destination} />
          : result.output && <pre tabIndex={0}>{result.output}</pre>}
      </section>
    ),
  };
}
