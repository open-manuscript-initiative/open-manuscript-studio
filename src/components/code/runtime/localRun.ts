import { withinBudget } from '../checks/project';
import { runBoundedLocalWorker, type LocalWorkerPort } from '../../../services/boundedLocalWorker';
import { prepare } from './prepare';
import { decodeResult, maxSource, timeLimit, type Job, type Result, type Runnable } from './protocol';

export type LocalOutcome = (Result & { imageId?: string }) | { status: 'unavailable' | 'timeout' | 'tooLarge' };
export type ModuleCache = { current: Pick<Job, 'language' | 'module'> | null };

// Reuse only compiled instructions. Every execution gets a fresh bounded worker.
export function runLocalSource(
  language: Runnable, source: string, signal: AbortSignal, cache: ModuleCache, started?: () => void, project?: Job['project'], trace = false, coverage = false, cellStart = 0, measure = false,
): Promise<LocalOutcome> {
  return runLocalJob({ language, source, project, trace, coverage, cellStart, measure }, signal, cache, started);
}

export async function runLocalJob(
  job: Pick<Job, 'language' | 'source' | 'project' | 'trace' | 'coverage' | 'cellStart' | 'measure' | 'explain'>,
  signal: AbortSignal, cache: ModuleCache, started?: () => void,
): Promise<LocalOutcome> {
  const { language, source, project } = job;
  signal.throwIfAborted();
  if ((project && !withinBudget(project)) || source.length > maxSource || new TextEncoder().encode(source).length > maxSource || source.includes('\0')) {
    return { status: 'tooLarge' };
  }
  const loading = new AbortController();
  const cancel = () => loading.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 60_000);
  try {
    const engine = language === 'typescript' ? 'javascript' : language;
    const module = cache.current?.language === engine ? cache.current.module : await prepare(language, loading.signal);
    loading.signal.throwIfAborted();
    clearTimeout(timer);
    cache.current = { language: engine, module };
    started?.();
    const outcome = await runBoundedLocalWorker(
      () => new Worker(new URL('./source.worker.ts', import.meta.url),
        { type: 'module', name: 'omi-local-source' }) as unknown as LocalWorkerPort<Job>,
      { ...job, module }, decodeResult, timeLimit, signal,
    );
    return outcome.status === 'completed' ? outcome.value
      : { status: outcome.reason === 'timeout' ? 'timeout' : 'unavailable' };
  } catch {
    signal.throwIfAborted();
    return { status: 'unavailable' };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}
