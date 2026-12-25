import type { CodeLanguage } from '../../../model/codeFiles';
import { fits, withinBudget } from './project';
import { projectModes } from './editingModes';

const supported: CodeLanguage[] = [...projectModes, 'javascript', 'typescript', 'jsx', 'tsx', 'python', 'json', 'css', 'html', 'markdown', 'yaml'];
export const canFormat = (language: CodeLanguage) => supported.includes(language);
export type FormatJob = { language: CodeLanguage; source: string; indent: string; name: string };

export function formatSources(jobs: FormatJob[]): Promise<string[] | undefined> {
  if (!withinBudget(jobs) || jobs.some(job => !canFormat(job.language) || !fits(job.source))) return Promise.resolve(undefined);
  return new Promise(resolve => {
    let worker: Worker | undefined;
    function finish(result?: string[]) {
      clearTimeout(timer);
      worker?.terminate();
      resolve(result);
    }
    const timer = setTimeout(() => finish(), 15000);
    try {
      worker = new Worker(new URL('./format.worker.ts', import.meta.url), { type: 'module', name: 'omi-formatter' });
      worker.onmessage = ({ data }) => {
        if (!Array.isArray(data) || data.length !== jobs.length || data.some(item =>
          typeof item !== 'string' || item.includes('\0') || !fits(item))) return finish();
        finish(data);
      };
      worker.onerror = worker.onmessageerror = () => finish();
      worker.postMessage(jobs);
    } catch { finish(); }
  });
}
