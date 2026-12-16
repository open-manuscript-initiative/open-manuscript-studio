import { runBoundedLocalWorker, type LocalWorkerPort } from '../../services/boundedLocalWorker';
import type { BenchmarkJob, EvaluationJob, evaluateHtr, HtrJob, InferenceJob, Predictions, TrainingJob, trainHtr } from './htrJobs';
import { checkSchema, MAX_TRAINING_LINES, validateModel, profileOf, type HtrProfile } from './htrModel';
import { MAX_LINES, MAX_LINE_LENGTH } from './model';

async function run<T>(job: HtrJob, signal: AbortSignal, decode: (data: unknown) => T | undefined) {
  const result = await runBoundedLocalWorker(() => new Worker(new URL('./htr.worker.ts', import.meta.url),
    { type: 'module', name: 'omi-local-htr' }) as unknown as LocalWorkerPort<HtrJob>, job, decode, 60_000, signal);
  if (result.status !== 'completed') throw new Error(result.reason);
  return result.value;
}

export function startPretrained(hand: string, profile: HtrProfile, signal: AbortSignal) {
  return run({ action: 'start', profile, hand }, signal, data => {
    const model = validateModel(data, hand, false);
    if (profileOf(model) === profile && model.rounds === 0) return model;
  });
}

export function trainLocal(job: TrainingJob, signal: AbortSignal) {
  return run(job, signal, data => {
    const { used, exact, skipped, model, check: raw } = data as ReturnType<typeof trainHtr>;
    if (![used, exact, skipped].every(n => Number.isInteger(n) && n >= 0) ||
        exact > used || used > MAX_TRAINING_LINES || used + skipped > MAX_LINES * 2) return;
    if (!used) return { used, exact, skipped };
    const next = validateModel(model, job.hand, job.rtl);
    if (profileOf(next) !== profileOf(job.previous) || next.rounds !== (job.previous?.rounds ?? 0) + 1) return;
    const check = checkSchema.parse(raw);
    if ((check.before !== undefined) !== !!job.previous ||
        (check.source === 'held-out' ? check.pageId !== job.validation?.page.sha256 : check.lines !== used)) return;
    return { used, exact, skipped, model: next, check };
  });
}
export function readLocal(job: InferenceJob, signal: AbortSignal) {
  return run(job, signal, data => {
    const { suggestions, limited } = data as Predictions;
    if (typeof limited === 'boolean' && Array.isArray(suggestions) && suggestions.length === job.lines.length &&
      suggestions.every(s => typeof s === 'string' && s.length <= MAX_LINE_LENGTH && !/[\r\n\u2028\u2029]/.test(s)))
      return { suggestions, limited };
  });
}

export function evaluateLocal(job: EvaluationJob | BenchmarkJob, signal: AbortSignal) {
  return run(job, signal, data => {
    const { errors, characters, lines, unread } = data as ReturnType<typeof evaluateHtr>;
    if ([errors, characters, lines, unread].every(n => Number.isSafeInteger(n) && n >= 0) &&
      lines > 0 && lines <= MAX_LINES && unread <= lines && characters >= lines && characters <= 128 * lines)
      return { errors, characters, lines, unread };
  });
}
