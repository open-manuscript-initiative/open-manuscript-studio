import { type Ask } from './consoleInput';
import { execute, type Pause } from './execute';
import { liveScript } from './liveScript';
import { formatLog, placeholders, watchValue } from './watch';
import { decodePoint, hitCounter, matchesStop, lineLimits, shouldPause, type Advance, type Point, type Settings } from './debugFrames';
import type { Job, Result } from './protocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage: (data: Result | { log: string } | { output: string; prompt: string; sequence: number } | { point: Point; sequence: number }) => void;
};

scope.onmessage = async ({ data }: MessageEvent<{ job: Job; settings: Settings }>) => {
  scope.onmessage = null;
  const { job, settings } = data;
  const limits = lineLimits(job.project!);
  let stops = settings.stops;
  job.exceptions = settings.exceptions;
  const eligible = hitCounter();
  const expressions = [...settings.watches, ...stops.flatMap(s => placeholders(s.log ?? ''))];
  job.priority = [...new Set([...expressions.flatMap(expr => watchValue(expr)?.roots ?? []), ...stops.flatMap(s => s.condition ? [s.condition.key] : [])])];
  let advance: Advance = stops.length || settings.exceptions ? 'continue' : 'into';
  let depth = 0;
  let sequence = 0;
  const ask: Ask | undefined = job.config?.interactive ? (output, prompt) =>
    new Promise(resolve => {
      scope.onmessage = ({ data: command }) => {
        if (command.sequence !== sequence) return;
        scope.onmessage = null;
        resolve(command.answer);
      };
      scope.postMessage({ output, prompt, sequence: ++sequence });
    }) : undefined;
  let last: Point | undefined;
  let logged = 0;
  function suspend(point: Point) {
    return new Promise<void>(resume => {
      scope.onmessage = ({ data: command }) => {
        if (command.sequence !== sequence) return;
        scope.onmessage = null;
        stops = command.stops;
        depth = point.stack.length;
        advance = command.step;
        resume();
      };
      scope.postMessage({ point, sequence: ++sequence });
    });
  };
  const pause: Pause = row => {
    const point = decodePoint(row, limits);
    if (!point) return;
    if (settings.exceptions) last = point;
    if (point.exception && settings.exceptions && point.exception !== 'throw') return suspend(point);
    const top = point.stack[0]!;
    const active = stops.length ? eligible(stops.filter(stop => stop.file === top.file && stop.line === top.line)) : stops;
    if (logged <= 100) for (const { log, ...stop } of active) {
      if (!log || !matchesStop(point, [stop])) continue;
      if (logged++ === 100) { scope.postMessage({ log: '' }); break; }
      scope.postMessage({ log: (stop.file + ':' + stop.line + ' · ' + formatLog(log, point)).slice(0, 512) });
    }
    if ((point.exception && settings.exceptions) || shouldPause(point, active, advance, depth)) return suspend(point);
  };
  try {
    const js = job.language === 'javascript' || job.language === 'typescript';
    const result = await (js ? liveScript(job, pause, ask) : execute(job, job.config ? undefined : pause, ask));
    if (result.status === 'failed' && last && !last.exception && job.language !== 'python') {
      await suspend({ ...last, exception: '<failed>' });
    }
    scope.postMessage(result);
  } catch (error) {
    scope.postMessage({ status: 'failed', output: String(error).slice(0, 1024) });
  }
};
