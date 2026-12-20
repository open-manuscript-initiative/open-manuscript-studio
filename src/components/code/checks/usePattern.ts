import { useEffect, useState } from 'react';
import { readPattern, type PatternRequest, type PatternResult } from '../../../model/projectRegex';
import type { FindOptions } from '../../../model/projectSearch';
import { runBoundedLocalWorker, type LocalWorkerPort } from '../../../services/boundedLocalWorker';
import type { ProjectFile } from './project';

export function usePattern(files: ProjectFile[], options: FindOptions, active: boolean) {
  const [last, set] = useState<{ files: ProjectFile[]; options: FindOptions; result: PatternResult }>();
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const sources = files.map(file => file.source);
      const outcome = await runBoundedLocalWorker(() =>
        new Worker(new URL('./regex.worker.ts', import.meta.url), { type: 'module', name: 'omi-pattern' }) as unknown as LocalWorkerPort<PatternRequest>,
      { sources, options }, data => readPattern(data, sources), 1500, controller.signal).catch(() => undefined);
      if (outcome && !controller.signal.aborted) set({ files, options,
        result: outcome.status === 'completed' ? outcome.value : 'timeout' });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [files, options, active]);
  return active && last?.files === files && last.options === options ? last.result : undefined;
}
