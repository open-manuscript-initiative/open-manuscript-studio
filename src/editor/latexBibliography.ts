import { getBibliographicIdentifier, normalizeDoi } from '../model/citations';
import { noteBibliography, type NoteBibliography } from '../model/latexNoteBibliography';
import { citationLabel } from '../model/latexNoteContent';
import { normalizeExternalHref } from '../model/richText';
import { sha256HexSync } from '../model/stateDigest';
import { escapeLatexText } from '../services/latexEscaping';
import { parseReferenceInterchange } from '../services/referenceInterchange';
import type { OmiBibliographicRecord as Record } from '../types/omi';
import type { LatexFile } from './latexFiles';

type Field = { from: number; to: number };
type Entry = { from: number; to: number; key: string; fields: Map<string, Field>; record?: Record };
type Resource = { name: string; id: string };
const limit = 2000;

// The archive's existing file identity scopes a record to its own project.
// No source paths, record metadata or new fields in the pinned source map.
function recordId(file: Resource, key: string) {
  return 'bib-' + sha256HexSync(new TextEncoder().encode(JSON.stringify([file.id, key]))).slice(0, 32);
}

function end(source: string, from: number) {
  const close = source[from] === '(' ? ')' : source[from] === '"' ? '"' : '}';
  let depth = 0, quoted = false;
  for (let i = from + 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (!depth && !quoted && ch === close) return i + 1;
    if (!depth && ch === '"') quoted = !quoted;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth < 0) break;
  }
  return -1;
}

// Parse only literal field boundaries. The reference interchange adapter
// remains the single authority for converting bibliographic values.
function entries(source: string, file: Resource) {
  const result: Entry[] = [];
  const token = /%[^\r\n]*|@([a-z]+)\s*[{(]/gi;
  const field = /\s*([a-z][\w-]*)\s*=\s*/iy;
  const key = /\s*([^,\s{}()]+)\s*,/y;
  let m;
  while ((m = token.exec(source))) {
    if (!m[1]) continue;
    const pos = token.lastIndex;
    const to = end(source, pos - 1);
    if (to < 0) break;
    token.lastIndex = to;
    if (/^(?:string|comment|preamble)$/i.test(m[1])) continue;
    key.lastIndex = pos;
    const id = key.exec(source)?.[1];
    if (!id || id.length > 256 || !citationLabel('\\cite{' + id + '}')) continue;
    const item: Entry = { from: m.index, to, key: id, fields: new Map() };
    if (result.push(item) > limit) throw Error('bibliography limit');
    if (to - m.index > 65536) continue;
    let at = key.lastIndex;
    while (at < to - 1) {
      while (at < to - 1 && /\s/.test(source[at]!)) at++;
      if (at === to - 1) break;
      field.lastIndex = at;
      const name = field.exec(source)?.[1]?.toLowerCase();
      if (!name || item.fields.has(name) || item.fields.size >= 128) break;
      const from = field.lastIndex;
      if (source[from] === '{' || source[from] === '"') at = end(source, from);
      else {
        at = from;
        while (/\d/.test(source[at] ?? '')) at++;
      }
      if (at <= from || at >= to) { at = -1; break; }
      item.fields.set(name, { from, to: at });
      while (at < to - 1 && /\s/.test(source[at]!)) at++;
      if (source[at] === ',') at++;
      else if (at !== to - 1) break;
    }
    if (at !== to - 1 || !item.fields.has('title')) continue;
    const record = parseReferenceInterchange(source.slice(item.from, to), 'bibtex').records[0];
    if (record && getBibliographicIdentifier(record, 'bibtex') === id &&
        (!record.url || (/^https?:\/\//i.test(record.url) && normalizeExternalHref(record.url)))) {
      item.record = { ...record, id: recordId(file, id) };
    }
  }
  return result;
}

const doi = (r: Record) => normalizeDoi(getBibliographicIdentifier(r, 'doi') ?? '').toLowerCase();

export function projectBibliography(files: LatexFile[], resources: Set<string>, refs: Resource[], base?: NoteBibliography) {
  const records: Record[] = [];
  const blocked = new Set<string>();
  const declared = new Map<string, Record>();
  let total = 0;
  for (const [i, file] of files.entries()) {
    if (!resources.has(file.name)) continue;
    for (const entry of entries(file.source, refs[i]!)) {
      if (++total > limit) throw Error('bibliography limit');
      if (!entry.record || declared.has(entry.key)) blocked.add(entry.key);
      else declared.set(entry.key, entry.record);
    }
  }
  const existing = new Map(base?.records.map(r => [r.id, r]));
  const known = new Set([...existing.values()].map(doi).filter(Boolean));
  for (const [key, record] of declared) {
    if (blocked.has(key)) continue;
    if (base?.targets.has(key)) {
      const match = existing.get(base.targets.get(key)!);
      if (!match || match.title !== record.title || (doi(match) && doi(record) && doi(match) !== doi(record)) ||
          (match.issued && record.issued && match.issued !== record.issued) ||
          (value(match, 'author') && value(record, 'author') && value(match, 'author') !== value(record, 'author'))) blocked.add(key);
      continue;
    }
    const identifier = doi(record);
    if (identifier && known.has(identifier)) { blocked.add(key); continue; }
    if (identifier) known.add(identifier);
    records.push(record);
  }
  const bibliography = noteBibliography([...(base?.records ?? []), ...records], base?.style, base?.locale, [], base?.bodyStyle);
  // An unrelated manuscript record must not silently satisfy a citation
  // that the external project's own bibliography cannot resolve.
  for (const key of bibliography.targets.keys()) {
    if (blocked.has(key) || !declared.has(key)) bibliography.targets.delete(key);
  }
  return { records, bibliography, blocked: [...blocked], total, resources: [...resources] };
}

const mappings = {
  title: ['title'], subtitle: ['subtitle'], issued: ['date', 'year'], containerTitle: ['journaltitle', 'journal', 'booktitle'],
  place: ['location', 'address'], publisher: ['publisher'], volume: ['volume'], issue: ['number', 'issue'],
  pages: ['pages'], language: ['language', 'langid'], url: ['url'], accessed: ['urldate'],
  doi: ['doi'], isbn: ['isbn'], issn: ['issn'], author: ['author'], editor: ['editor'], translator: ['translator'],
};
type Property = keyof typeof mappings;

function value(record: Record, property: Property) {
  if (property === 'author' || property === 'editor' || property === 'translator') {
    return record.contributors.filter(c => c.role === property).map(c =>
      c.literalName || [c.familyName, c.givenName].filter(Boolean).join(', ')).join(' and ');
  }
  if (property === 'doi' || property === 'isbn' || property === 'issn') return getBibliographicIdentifier(record, property) ?? '';
  return record[property] ?? '';
}

function literal(text: string) {
  if (text.length > 8192 || /[\\{}"\r\n\0^~]/.test(text)) throw Error('unsupported BibTeX value');
  // Only accept plain values the BibTeX reader can recover exactly.
  // Escape them in one pass so generated backslashes are never reprocessed.
  return escapeLatexText(text);
}

// Never regenerate the whole database. Preserve ordering, comments, other
// entries, field spelling and the delimiters of existing string fields.
export function updateBibliography(file: LatexFile, ref: Resource, records: ReadonlyMap<string, Record>) {
  const { source } = file;
  const edits: (Field & { text: string })[] = [];
  const expected = new Map<string, Record>();
  const eol = source.match(/\r\n?|\n/)?.[0] ?? '\n';
  for (const entry of entries(source, ref)) {
    const before = entry.record;
    if (!before) continue;
    const after = records.get(before.id);
    if (!after) continue;
    if (getBibliographicIdentifier(after, 'bibtex') !== entry.key || before.type !== after.type || !after.title.trim()) throw Error('record identity');
    const add: string[] = [];
    for (const property of Object.keys(mappings) as Property[]) {
      const next = value(after, property);
      if (value(before, property) === next) continue;
      const names = mappings[property]!;
      const aliases = names.filter(name => entry.fields.has(name));
      if (aliases.length > 1) throw Error('ambiguous field');
      const span = entry.fields.get(aliases[0]!);
      const encoded = literal(next);
      if (span) {
        const open = source[span.from];
        const text = open === '"' ? '"' + encoded + '"' : open !== '{' && /^\d+$/.test(encoded) ? encoded : '{' + encoded + '}';
        edits.push({ ...span, text });
      } else {
        const name = property === 'containerTitle' && after.type === 'book-chapter' ? 'booktitle' :
          property === 'containerTitle' && !entry.fields.has('date') ? 'journal' :
          property === 'issued' && /^\d{4}$/.test(next) ? 'year' : names[0]!;
        add.push(name + ' = {' + encoded + '}');
      }
      expected.set(before.id, after);
    }
    if (add.length) {
      const at = entry.to - 1;
      const comma = source.slice(entry.from, at).trimEnd().endsWith(',') ? '' : ',';
      edits.push({ from: at, to: at, text: comma + eol + '  ' + add.join(',' + eol + '  ') + eol });
    }
  }
  if (!edits.length) return file;
  let output = '', cursor = 0;
  for (const edit of edits.sort((a, b) => a.from - b.from)) {
    if (edit.from < cursor) throw Error('overlap');
    output += source.slice(cursor, edit.from) + edit.text;
    cursor = edit.to;
  }
  output += source.slice(cursor);
  for (const { record } of entries(output, ref)) {
    if (!record) continue;
    const wanted = expected.get(record.id);
    if (!wanted) continue;
    for (const property of Object.keys(mappings) as Property[]) {
      if (value(wanted, property) !== value(record, property)) throw Error('bibliography replay');
    }
    expected.delete(record.id);
  }
  if (expected.size) throw Error('lost record');
  return { name: file.name, source: output };
}
