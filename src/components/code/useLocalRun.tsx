import { useLayoutEffect, useRef, useState } from 'react';
import { Play, Square, X } from 'lucide-react';
import type { Text } from '@codemirror/state';
import type { CodeTarget } from './useCodeEditor';
import { OutputView } from './OutputView';
import type { CodeLanguage, CodeOutput } from '../../editor/codeDocument';
import type { codeEditorCopy } from '../../i18n/codeEditor';
import { runBoundedLocalWorker, type LocalWorkerPort } from '../../services/boundedLocalWorker';
import { prepare } from './runtime/prepare';
import { canRun, decodeResult, maxSource, timeLimit, type Job, type Result } from './runtime/protocol';

type Status = Result['status'] | 'preparing' | 'running' | 'unavailable' | 'stopped' | 'timeout' | 'tooLarge';
interface Run {
  doc: Text;
  language: CodeLanguage;
  status: Status;
  output: string;
}

export function useLocalRun(
  doc: Text, language: CodeLanguage, copy: ReturnType<typeof codeEditorCopy>,
  locale: string, insertOutput?: (output: CodeOutput, includeSource: boolean, refreshId?: string, linkSource?: boolean) => void, destination?: CodeTarget, rerun = false,
) {
  const active = useRef<AbortController | null>(null);
  const compiled = useRef<Pick<Job, 'language' | 'module'> | null>(null);
  const [last, setLast] = useState<Run>();
  const result = last?.doc === doc && last.language === language ? last : undefined;
  // Switching back to a previous language must not restore an aborted run.
  if (last && !result) setLast(undefined);
  const running = result?.status === 'preparing' || result?.status === 'running';

  useLayoutEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, [doc, language]);

  const publish = (status: Status, output = '') => setLast({ doc, language, status, output });
  function stop() {
    active.current?.abort();
    active.current = null;
    publish('stopped');
  }

  async function run() {
    if (!canRun(language) || !doc.length || active.current) return;
    if (doc.length > maxSource) return publish('tooLarge');
    const source = doc.toString();
    if (new TextEncoder().encode(source).length > maxSource || source.includes('\0')) return publish('tooLarge');

    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    publish('preparing');
    const loading = setTimeout(() => {
      if (active.current !== controller) return;
      controller.abort();
      active.current = null;
      publish('unavailable');
    }, 60_000);
    try {
      const engine = language === 'typescript' ? 'javascript' : language;
      const module = compiled.current?.language === engine ? compiled.current.module : await prepare(language, signal);
      signal.throwIfAborted();
      clearTimeout(loading);
      // Reuse only compiled instructions. No guest memory survives termination.
      compiled.current = { language: engine, module };
      publish('running');
      const outcome = await runBoundedLocalWorker(
        () => new Worker(new URL('./runtime/source.worker.ts', import.meta.url),
          { type: 'module', name: 'omi-local-source' }) as unknown as LocalWorkerPort<Job>,
        { module, language, source }, decodeResult, timeLimit, signal,
      );
      if (signal.aborted) return;
      if (outcome.status === 'completed') publish(outcome.value.status, outcome.value.output);
      else publish(outcome.reason === 'timeout' ? 'timeout' : 'unavailable');
    } catch {
      if (!signal.aborted) publish('unavailable');
    } finally {
      clearTimeout(loading);
      if (active.current === controller) active.current = null;
    }
  }

  const action = rerun ? copy.rerun : copy.run;
  const title = canRun(language) ? action + ' (Ctrl/⌘ + Enter)' : copy.supported;
  return {
    run,
    clear: () => setLast(undefined),
    control: running ? (
      <button type="button" className="code-stop" aria-label={copy.stop} title={copy.stop} onClick={stop}>
        <Square aria-hidden="true" size={16} />{copy.stop}
      </button>
    ) : (
      <div className="code-run-action" title={title}>
        <button type="button" className="code-run" aria-label={action} disabled={!canRun(language) || !doc.length}
          onClick={() => void run()}><Play aria-hidden="true" size={16} />{action}</button>
      </div>
    ),
    panel: result && (
      <section className="code-output" aria-label={copy.output} data-state={result.status}>
        <div>
          <strong>{copy.output}</strong>
          <span role="status">{copy[result.status]}</span>
          {!running && <button type="button" aria-label={copy.clearOutput} title={copy.clearOutput}
            onClick={() => setLast(undefined)}><X size={16} /></button>}
        </div>
        {result.status === 'done' && result.output.trim()
          ? <OutputView output={result.output} language={language} locale={locale} copy={copy}
              insert={insertOutput} destination={destination} />
          : result.output && <pre tabIndex={0}>{result.output}</pre>}
      </section>
    ),
  };
}
