import wasm from '@jitl/quickjs-wasmfile-release-asyncify/wasm?url';
import { withinBudget, type ProjectFile } from '../checks/project';
import type { LocalOutcome } from './localRun';
import { prepare } from './prepare';
import { canRun, decodeResult, timeLimit } from './protocol';
import { lineLimits, readPoint, type Settings, type Advance, type Point, type Stop } from './debugFrames';

export type LiveFrame = Point & { resume: (step: Advance, stops: Stop[]) => void };
const unavailable = { status: 'unavailable' } as const;

export async function liveRun(files: ProjectFile[], settings: Settings, signal: AbortSignal,
  onPause: (frame: LiveFrame) => void): Promise<LocalOutcome> {
  const { source, language } = files[0]!;
  if (!canRun(language) || language === 'sql') return unavailable;
  if (!withinBudget(files)) return { status: 'tooLarge' };
  const limits = lineLimits(files);
  const loading = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  const js = language === 'javascript' || language === 'typescript';
  const module = js ? await WebAssembly.compile(await (await fetch(wasm, {
    signal: loading, credentials: 'omit', redirect: 'error',
  })).arrayBuffer()) : await prepare(language, loading);
  loading.throwIfAborted();
  const worker = new Worker(new URL('./live.worker.ts', import.meta.url), { type: 'module', name: 'omi-live-debug' });
  return new Promise(resolve => {
    let finished = false;
    let remaining = timeLimit;
    let started = performance.now();
    let sequence = 0;
    let paused = false;
    const timeout = () => finish({ status: 'timeout' });
    let timer = setTimeout(timeout, remaining);
    function finish(outcome: LocalOutcome) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      worker.terminate();
      signal.removeEventListener('abort', abort);
      resolve(outcome);
    }
    const abort = () => finish(unavailable);
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = worker.onmessageerror = abort;
    worker.onmessage = ({ data }) => {
      if (finished || paused) return;
      clearTimeout(timer);
      remaining -= performance.now() - started;
      if (remaining <= 0) return timeout();
      const result = decodeResult(data);
      if (result) return finish(result);
      const point = readPoint(data?.point, limits);
      if (!point || data.sequence !== ++sequence) return abort();
      paused = true;
      onPause({ ...point, resume(step, stops) {
        if (finished || !paused || sequence !== data.sequence) return;
        paused = false;
        started = performance.now();
        timer = setTimeout(timeout, remaining);
        worker.postMessage({ sequence, step, stops });
      } });
    };
    try { worker.postMessage({ job: { source, language, module, project: files, trace: true }, settings }); }
    catch { abort(); }
  });
}
