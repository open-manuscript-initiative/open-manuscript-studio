import { canAsk, maxInput, maxLine, validInput, type Question, type RunInput } from './consoleInput';
import wasm from '@jitl/quickjs-wasmfile-release-asyncify/wasm?url';
import { withinBudget, type ProjectFile } from '../checks/project';
import type { LocalOutcome } from './localRun';
import { prepare } from './prepare';
import { canRun, decodeResult, maxOutput, timeLimit } from './protocol';
import { lineLimits, readPoint, type Settings, type Advance, type Point, type Stop } from './debugFrames';

export type LiveFrame = Point & { resume: (step: Advance, stops: Stop[]) => void };
const unavailable = { status: 'unavailable' } as const;

export async function liveRun(files: ProjectFile[], settings: Settings, signal: AbortSignal,
  onPause: (frame: LiveFrame) => void, config?: RunInput, onInput?: (question: Question) => void,
  onLog?: (message: string) => void): Promise<LocalOutcome> {
  if (!files.length || signal.aborted) return unavailable;
  const { source, language } = files[0]!;
  if (!canRun(language) || language === 'sql' || language === 'r') return unavailable;
  if (config && (!validInput(config) || (config.interactive && (!canAsk(language) || !onInput)))) return unavailable;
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
    let inputLength = 0;
    let logs = 0;
    let paused = false;
    const timeout = () => finish({ status: 'timeout' });
    let timer = setTimeout(timeout, remaining);
    // Suspension is user think time, but may not retain a guest indefinitely.
    const lifetime = setTimeout(timeout, 30 * 60_000);
    const pauseLimit = 5 * 60_000;
    function finish(outcome: LocalOutcome) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(lifetime);
      worker.terminate();
      signal.removeEventListener('abort', abort);
      resolve(outcome);
    }
    const abort = () => finish(unavailable);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) { abort(); return; }
    worker.onerror = worker.onmessageerror = abort;
    worker.onmessage = ({ data }) => {
      if (finished || paused) return;
      if (!config && typeof data?.log === 'string' && data.log.length <= 512 && logs++ <= 100) return onLog?.(data.log);
      clearTimeout(timer);
      remaining -= performance.now() - started;
      if (remaining <= 0) return timeout();
      const result = decodeResult(data);
      if (result) return finish(result);
      if (config) {
        if (!config.interactive || !onInput || typeof data?.prompt !== 'string' || data.prompt.length > 512 ||
            typeof data.output !== 'string' || data.output.length > maxOutput || data.sequence !== ++sequence ||
            sequence > 128) return abort();
        paused = true;
        timer = setTimeout(timeout, pauseLimit);
        onInput({ output: data.output, prompt: data.prompt, answer(answer) {
          if (finished || !paused || sequence !== data.sequence) return;
          if (answer !== null && (answer.length > maxLine || /[\r\n\0]/.test(answer) ||
              (inputLength += answer.length + 1) > maxInput)) return finish({ status: 'tooLarge' });
          clearTimeout(timer);
          paused = false;
          started = performance.now();
          timer = setTimeout(timeout, remaining);
          worker.postMessage({ sequence, answer });
        } });
        return;
      }
      const point = readPoint(data?.point, limits);
      if (!point || data.sequence !== ++sequence) return abort();
      paused = true;
      timer = setTimeout(timeout, pauseLimit);
      onPause({ ...point, resume(step, stops) {
        if (finished || !paused || sequence !== data.sequence) return;
        clearTimeout(timer);
        paused = false;
        started = performance.now();
        timer = setTimeout(timeout, remaining);
        worker.postMessage({ sequence, step, stops });
      } });
    };
    try { worker.postMessage({ job: { source, language, module, project: files, trace: !config, config }, settings }); }
    catch { abort(); }
  });
}
