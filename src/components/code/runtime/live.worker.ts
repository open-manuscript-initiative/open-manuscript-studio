import { type Ask } from './consoleInput';
import { execute, type Pause } from './execute';
import { liveScript } from './liveScript';
import { decodePoint, lineLimits, shouldPause, type Advance, type Point, type Settings } from './debugFrames';
import type { Job, Result } from './protocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage: (data: Result | { output: string; prompt: string; sequence: number } | { point: Point; sequence: number }) => void;
};

scope.onmessage = async ({ data }: MessageEvent<{ job: Job; settings: Settings }>) => {
  scope.onmessage = null;
  const { job, settings } = data;
  const limits = lineLimits(job.project!);
  let stops = settings.stops;
  job.priority = [...new Set([...settings.watches, ...stops.flatMap(s => s.condition ? [s.condition.key] : [])])];
  let advance: Advance = stops.length ? 'continue' : 'into';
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
  const pause: Pause = row => {
    const point = decodePoint(row, limits);
    if (!point || !shouldPause(point, stops, advance, depth)) return;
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
  try {
    const js = job.language === 'javascript' || job.language === 'typescript';
    scope.postMessage(await (js ? liveScript(job, pause, ask) : execute(job, job.config ? undefined : pause, ask)));
  } catch (error) {
    scope.postMessage({ status: 'failed', output: String(error).slice(0, 1024) });
  }
};
