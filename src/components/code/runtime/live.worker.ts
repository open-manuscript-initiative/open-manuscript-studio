import { execute, type Pause } from './execute';
import { liveScript } from './liveScript';
import { decodePoint, lineLimits, matchesStop, type Point, type Settings } from './debugFrames';
import type { Job, Result } from './protocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage: (data: Result | { point: Point; sequence: number }) => void;
};

scope.onmessage = async ({ data }: MessageEvent<{ job: Job; settings: Settings }>) => {
  scope.onmessage = null;
  const { job, settings } = data;
  const limits = lineLimits(job.project!);
  let stops = settings.stops;
  job.priority = [...new Set([...settings.watches, ...stops.flatMap(s => s.condition ? [s.condition.key] : [])])];
  let single = !stops.length;
  let sequence = 0;
  const pause: Pause = row => {
    const point = decodePoint(row, limits);
    if (!point || (!single && !matchesStop(point, stops))) return;
    return new Promise<void>(resume => {
      scope.onmessage = ({ data: command }) => {
        if (command.sequence !== sequence) return;
        scope.onmessage = null;
        stops = command.stops;
        single = command.step;
        resume();
      };
      scope.postMessage({ point, sequence: ++sequence });
    });
  };
  try {
    const js = job.language === 'javascript' || job.language === 'typescript';
    scope.postMessage(await (js ? liveScript(job, pause) : execute(job, pause)));
  } catch (error) {
    scope.postMessage({ status: 'failed', output: String(error).slice(0, 1024) });
  }
};
