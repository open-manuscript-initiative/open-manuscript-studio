import { execute, type Pause } from './execute';
import { liveScript } from './liveScript';
import type { Job, Result } from './protocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage: (data: Result | { line: number; values: string; sequence: number }) => void;
};

scope.onmessage = async ({ data }: MessageEvent<{ job: Job; stops: number[] }>) => {
  scope.onmessage = null;
  const { job } = data;
  let stops = new Set(data.stops);
  let single = !stops.size;
  let sequence = 0;
  const pause: Pause = row => {
    const match = /^@omi:(\d+):([\s\S]*)$/.exec(row);
    if (!match) return;
    const line = Number(match[1]);
    if (!single && !stops.has(line)) return;
    return new Promise<void>(resume => {
      scope.onmessage = ({ data: command }) => {
        if (command.sequence !== sequence) return;
        scope.onmessage = null;
        stops = new Set(command.stops);
        single = command.step;
        resume();
      };
      scope.postMessage({ line, values: match[2]!.slice(0, 512), sequence: ++sequence });
    });
  };
  try {
    const js = job.language === 'javascript' || job.language === 'typescript';
    scope.postMessage(await (js ? liveScript(job, pause) : execute(job, pause)));
  } catch (error) {
    scope.postMessage({ status: 'failed', output: String(error).slice(0, 1024) });
  }
};
