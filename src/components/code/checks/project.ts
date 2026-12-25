import type { Discovery } from './importDiscovery';
export { fileIndex } from '../../../model/codeFiles';
import { languageForFile } from '../../../model/codeFiles';
import { checkLimit, readReport, type CheckInput, type Report, type Issue } from './protocol';

export type ProjectFile = CheckInput & { name: string };
export type ProjectInput = { pythonTypes?: boolean; files: ProjectFile[]; typed: boolean; js: boolean };
export type LinkRange = Pick<Issue, 'from' | 'to'>;
// One location per distinct dependency, in the same order as links.
export type FileReport = Report & { links: number[]; locations: LinkRange[]; discoveries?: Discovery[]; status?: 'limit' | 'unavailable' | 'typeSkipped' | 'typeFailed' };
export type ProjectReport = FileReport[];
export const projectLimit = 4 * 1024 * 1024;
export const fileLimit = 256;
export const scripts = ['typescript', 'tsx', 'javascript', 'jsx'];
export function isTyped(file: CheckInput, input: ProjectInput) {
  return ['typescript', 'tsx'].includes(file.language) ? input.typed :
    ['javascript', 'jsx'].includes(file.language) && input.js;
}

export function simpleSourceName(name: string) {
  return name.length <= 255 && /^[\p{L}\p{N}_-][\p{L}\p{N}\p{M}_. -]*$/u.test(name);
}

// Only offer an editable draft for literal, flat local references. Do not
// reinterpret package names, escaped strings, subdirectories or URLs as files.
export function missingSourceName(file: ProjectFile, item: Issue) {
  if (item.rule === 'missing') return localReferenceName(file, item);
}

export function localReferenceName(file: ProjectFile, item: Issue) {
  if (item.computed || file.name.includes('/') || item.pythonBinding === 'nested' || item.to - item.from > 256) return;
  const literal = file.source.slice(item.from, item.to);
  const script = file.language === 'javascript' || file.language === 'typescript';
  let name: string;
  if (script || file.language === 'lua') {
    const path = /^(['"])\.\/(.+)\1$/u.exec(literal)?.[2];
    if (!path) return;
    name = path;
    if (file.language === 'lua' && !name.endsWith('.lua')) name += '.lua';
    if (script && !name.includes('.')) name += file.language === 'typescript' ? '.ts' : '.js';
  } else if (file.language === 'python') name = literal + '.py';
  else if (file.language === 'sql') name = literal.replace(/^\.\//, '');
  else return;
  if (!simpleSourceName(name)) return;
  const language = languageForFile(name);
  if (script ? ['javascript', 'typescript', 'json'].includes(language) : language === file.language) return name;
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
      !entry.links.every((index: number) => Number.isInteger(index) && index >= 0 && index < files.length) ||
      new Set(entry.links).size !== entry.links.length || !Array.isArray(entry.locations) ||
      entry.locations.length !== entry.links.length || !entry.locations.every((range: LinkRange) =>
        range && Number.isInteger(range.from) && Number.isInteger(range.to) &&
        range.from >= 0 && range.from < range.to && range.to <= files[i]!.source.length) ||
      (entry.status !== undefined && !['limit', 'unavailable', 'typeFailed'].includes(entry.status))) return;
    const items: Discovery[] | undefined = entry.discoveries;
    if (items !== undefined && (!Array.isArray(items) || items.length > 64 || !items.every(item =>
      item && Number.isInteger(item.from) && Number.isInteger(item.to) && item.from >= 0 &&
      item.to > item.from && item.to <= files[i]!.source.length &&
      ['resolved', 'possible', 'runtime', 'unmatched'].includes(item.state) &&
      Array.isArray(item.targets) && item.targets.length <= files.length &&
      new Set(item.targets).size === item.targets.length &&
      item.targets.every((j: number) => Number.isInteger(j) && j >= 0 && j < files.length) &&
      (item.state === 'resolved' ? item.targets.length && item.targets.every((j: number) => entry.links.includes(j)) :
        item.state === 'possible' || !item.targets.length)))) return;
    reports.push({ ...report, ...(items && { discoveries: items }), links: entry.links, locations: entry.locations, ...(entry.status ? { status: entry.status } : {}) });
  }
  return reports;
}
