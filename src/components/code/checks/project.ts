import { checkLimit, readReport, type CheckInput, type Report } from './protocol';

export type ProjectFile = CheckInput & { name: string };
export type ProjectInput = { files: ProjectFile[]; typed: boolean; js: boolean };
export type FileReport = Report & { links: number[]; status?: 'limit' | 'unavailable' | 'typeSkipped' | 'typeFailed' };
export type ProjectReport = FileReport[];
export const projectLimit = 4 * 1024 * 1024;
export const fileLimit = 256;
export const scripts = ['typescript', 'tsx', 'javascript', 'jsx'];
export function isTyped(file: CheckInput, input: ProjectInput) {
  return ['typescript', 'tsx'].includes(file.language) ? input.typed :
    ['javascript', 'jsx'].includes(file.language) && input.js;
}

export function fits(source: string) {
  return source.length <= checkLimit && new TextEncoder().encode(source).length <= checkLimit;
}

export function withinBudget(files: ProjectFile[]) {
  if (!files.length || files.length > fileLimit) return false;
  let bytes = 0;
  const encoder = new TextEncoder();
  for (const { source, name } of files) {
    if (source.length + name.length > projectLimit - bytes) return false;
    bytes += encoder.encode(source).length + encoder.encode(name).length;
  }
  return bytes <= projectLimit;
}

export function readProject(value: unknown, files: ProjectFile[], types: boolean): ProjectReport | undefined {
  if (!Array.isArray(value) || value.length !== files.length) return;
  const reports: ProjectReport = [];
  for (const [i, entry] of value.entries()) {
    const report = readReport(entry, files[i]!.source.length, types);
    if (!report || !Array.isArray(entry.links) || entry.links.length > files.length ||
      !entry.links.every((index: number) => Number.isInteger(index) && index >= 0 && index < files.length)
      || (entry.status !== undefined && !['limit', 'unavailable', 'typeFailed'].includes(entry.status))) return;
    reports.push({ ...report, links: entry.links, ...(entry.status ? { status: entry.status } : {}) });
  }
  return reports;
}

// Project source names are flat. Never normalize paths through the OS, use a
// package resolver, or choose an arbitrary file when a name is ambiguous.
export function fileIndex(files: ProjectFile[]) {
  const names = new Map<string, number[]>();
  files.forEach(({ name }, i) => {
    const key = name.normalize();
    const matches = names.get(key) ?? [];
    matches.push(i);
    names.set(key, matches);
  });
  const lookup = (name: string) => names.get(name.normalize()) ?? [];
  function script(specifier: string) {
    if (!specifier.startsWith('./')) return [];
    const key = specifier.replace(/^(?:\.\/)+/, '');
    if (key.includes('/') || key.includes('\\')) return [];
    const exact = lookup(key);
    if (exact.length) return exact;
    // ES modules commonly spell the emitted .js extension in a TypeScript import.
    if (/\.mjs$/.test(key)) return lookup(key.slice(0, -4) + '.mts');
    if (/\.cjs$/.test(key)) return lookup(key.slice(0, -4) + '.cts');
    if (/\.jsx?$/.test(key)) return ['.ts', '.tsx'].flatMap(ext => lookup(key.replace(/\.jsx?$/, ext)));
    return ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs', '.json'].flatMap(ext => lookup(key + ext));
  }
  return { lookup, script };
}
