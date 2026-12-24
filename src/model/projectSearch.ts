import type { SearchScope } from './projectSearchScope';
import { codeLimit } from './codeFiles';

export type FindOptions = SearchScope & { regex?: boolean; query: string; exact: boolean; word: boolean };
export type Location = { captures?: import('./projectRegex').Captures; index: number; from: number; to: number };
export type SearchReport = { hits: Location[]; truncated: boolean };
export const hitLimit = 300;
type Source = { id: string; source: string };
export type SourceChange = { id: string; before: string; after: string };

// Escape all metacharacters. Match offsets are UTF-16 offsets in the original
// text even when case folding would change the length of the search key.
export function findSources(files: Source[], options: FindOptions, page = 0): SearchReport {
  const hits: Location[] = [];
  if (!options.query || options.query.length > 256) return { hits, truncated: false };
  let skip = page * hitLimit;
  const literal = options.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const identifier = '[\\p{ID_Continue}$]';
  const pattern = new RegExp(options.word ? '(?<!' + identifier + ')' + literal + '(?!' + identifier + ')' : literal,
    options.exact ? 'gu' : 'giu');
  for (const [index, file] of files.entries()) {
    for (const match of file.source.matchAll(pattern)) {
      if (skip > 0) { skip--; continue; }
      if (hits.length === hitLimit) return { hits, truncated: true };
      hits.push({ index, from: match.index, to: match.index + match[0].length });
    }
  }
  return { hits, truncated: false };
}

export function previewChanges<T extends Location>(files: Source[], hits: T[], replacement: string | ((hit: T) => string)): SourceChange[] | undefined {
  if (hits.length > hitLimit) return;
  const groups = new Map<number, T[]>();
  for (const hit of hits) {
    const group = groups.get(hit.index) ?? [];
    group.push(hit);
    groups.set(hit.index, group);
  }
  const changes: SourceChange[] = [];
  for (const [index, group] of groups) {
    const file = files[index];
    if (!file) return;
    let cursor = 0;
    let after = '';
    for (const hit of group) {
      const { from, to } = hit;
      const text = typeof replacement === 'string' ? replacement : replacement(hit);
      if (text.length > 1024 || text.includes('\0')) return;
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < cursor || to < from || (to === from && !hit.captures) || to > file.source.length) return;
      after += file.source.slice(cursor, from) + text;
      cursor = to;
    }
    after += file.source.slice(cursor);
    if (after === file.source) continue;
    if (new TextEncoder().encode(after).length > codeLimit) return;
    changes.push({ id: file.id, before: file.source, after });
  }
  return changes;
}
