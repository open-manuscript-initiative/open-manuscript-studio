import { importName } from '../../../../scripts/code-tools/importNames.mjs';
import { discoveryLimit, importExpressions, importResolver } from '../checks/importDiscovery';
import { fileIndex, type ProjectFile } from '../checks/project';

type Range = { from: number; to: number };
type Sample = Range & { value: string; count: number; line: number; targets: number[] };
export type ImportRun = { status: 'unsupported' | 'timeout' | 'unavailable' } |
  { status: 'done' | 'failed'; rows: Sample[]; truncated: boolean };

// Ranges originate in the editor snapshot. A guest can only refer back to a
// numbered site, never provide an edit, source position or file to navigate to.
export function runtimeSites(file: ProjectFile) {
  const sites: Range[] = [];
  let truncated = false;
  const found = importExpressions(file);
  for (const { from, to, module, compileTime, package: group } of found) {
    if (group || compileTime || module !== undefined) continue;
    const expr = file.source.slice(from, to);
    if (/^(?:"[^"$#\\]*"|'[^'\\]*')$/.test(expr)) continue;
    if (to - from > 512 || from < (sites.at(-1)?.to ?? 0) || sites.length === discoveryLimit) {
      truncated = true;
      continue;
    }
    sites.push({ from, to });
  }
  return { sites, truncated: truncated || found.length > discoveryLimit };
}

export function readImports(files: ProjectFile[], request: ReturnType<typeof runtimeSites>, data: Record<string, unknown>): ImportRun {
  const { status, samples, truncated } = data;
  if (status === 'unsupported' || status === 'timeout' || status === 'unavailable') return { status };
  if ((status !== 'done' && status !== 'failed') || !Array.isArray(samples) ||
      samples.length > 64 || typeof truncated !== 'boolean') throw Error('Invalid import report');
  const resolve = importResolver(files, fileIndex(files));
  const seen = new Set<string>();
  let total = 0;
  const rows = samples.map(sample => {
    const { site, value, count } = sample;
    const range = request.sites[site];
    if (!Number.isInteger(site) || !range || !importName(value) || !Number.isSafeInteger(count) ||
        count < 1 || (total += count) > 256 || seen.has(site + ':' + value)) throw Error('Invalid import sample');
    seen.add(site + ':' + value);
    const line = files[0]!.source.slice(0, range.from).split('\n').length;
    const match = resolve(0, { ...range, values: [value] });
    return { ...range, line, count, value, targets: match?.targets ?? [] };
  });
  return { status, rows, truncated: request.truncated || truncated };
}
