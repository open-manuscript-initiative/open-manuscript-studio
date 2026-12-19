import { hitLimit, previewChanges, type Location } from '../../../model/projectSearch';
import { withinBudget, type ProjectFile } from './project';
import type { SymbolEdit } from './symbolRename';

const reserved = new Set(('False None True and as assert async await break class continue def del elif else except finally for ' +
  'from global if import in is lambda nonlocal not or pass raise return try while with yield __debug__').split(' '));

export type Occurrence = { site: Location; definition?: Location };
export type PythonIndex = { occurrences: Occurrence[]; unsafe: boolean };
const key = (site: Location) => site.index + ':' + site.from + ':' + site.to;

// Compare declaration identities by token ordinal, so longer names and
// changes to earlier lines cannot disguise capture in either direction.
export function pythonRename(files: ProjectFile[], position: number, next: string, before: PythonIndex,
  reindex: (files: ProjectFile[]) => PythonIndex | undefined) {
  if (before.unsafe || next.length > 128 || reserved.has(next) || next.normalize('NFKC') !== next ||
      !/^[_\p{ID_Start}][\p{ID_Continue}]*$/u.test(next) || next.startsWith('__')) return;
  const target = before.occurrences.find(({ site }) => !site.index && site.from <= position && position <= site.to)?.definition;
  if (!target || target.from === target.to) return;
  const previous = files[target.index]!.source.slice(target.from, target.to);
  if (previous === next || previous.startsWith('__') || previous.normalize('NFKC') !== previous) return;
  const edits: SymbolEdit[] = [];
  for (const { site, definition } of before.occurrences) {
    const spelling = files[site.index]!.source.slice(site.from, site.to);
    if (!definition && spelling === previous) return;
    if (!definition || key(definition) !== key(target)) continue;
    if (spelling !== previous || edits.length === hitLimit) return;
    edits.push({ ...site, after: next });
  }
  if (!edits.some(edit => key(edit) === key(target))) return;
  edits.sort((a, b) => a.index - b.index || a.from - b.from);
  const changes = previewChanges(files.map((file, i) => ({ id: String(i), source: file.source })), edits, next);
  if (!changes?.length) return;
  const updated = files.slice();
  for (const change of changes) updated[+change.id] = { ...files[+change.id]!, source: change.after };
  if (!withinBudget(updated)) return;
  const after = reindex(updated);
  if (!after || after.unsafe || before.occurrences.length !== after.occurrences.length) return;
  function identities(index: PythonIndex) {
    const positions = new Map(index.occurrences.map(({ site }, n) => [key(site), n]));
    return index.occurrences.map(({ definition }) => !definition ? -1 :
      definition.from === definition.to ? 'module:' + definition.index : positions.get(key(definition)));
  }
  const expected = identities(before);
  if (identities(after).some((value, i) => value === undefined || value !== expected[i])) return;
  return { edits };
}
