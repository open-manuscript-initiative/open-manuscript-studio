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
type Entry = { from: number; to: number; key: string; keyFrom: number; fields: Map<string, Field>; opaqueLinks?: boolean; record?: Record };
export type Resource = { name: string; id: string };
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

const dependencyFields = ['crossref', 'xref', 'xdata', 'related', 'entryset'];
const possibleDependency = /\b(?:crossref|xref|xdata|related|entryset)\s*=/i;

// Skip macros and concatenations without expanding them. A literal crossref
// later in the same entry still needs to follow its parent, even if the
// reference interchange adapter cannot import the entry as an editable work.
function fieldValue(source: string, from: number, close: number) {
  let at = from, literal = true;
  const atom = /[^#,\s"{}()]+/y;
  while (at < close) {
    if (source[at] === '{' || source[at] === '"') at = end(source, at);
    else {
      atom.lastIndex = at;
      if (!atom.test(source)) return;
      at = atom.lastIndex;
      literal = literal && /^\d+$/.test(source.slice(from, at));
    }
    if (at <= from || at > close) return;
    const to = at;
    while (at < close && /\s/.test(source[at]!)) at++;
    if (source[at] !== '#') return { to, at, literal };
    literal = false;
    at++;
    while (at < close && /\s/.test(source[at]!)) at++;
  }
}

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
    const item: Entry = { from: m.index, to, key: id, keyFrom: source.indexOf(id, pos), fields: new Map() };
    if (result.push(item) > limit) throw Error('bibliography limit');
    if (to - m.index > 65536) {
      item.opaqueLinks = possibleDependency.test(source.slice(key.lastIndex, to));
      continue;
    }
    let at = key.lastIndex;
    let literalOnly = true;
    while (at < to - 1) {
      while (at < to - 1 && /\s/.test(source[at]!)) at++;
      if (at === to - 1) break;
      field.lastIndex = at;
      const name = field.exec(source)?.[1]?.toLowerCase();
      if (!name || item.fields.has(name) || item.fields.size >= 128) break;
      const from = field.lastIndex;
      const value = fieldValue(source, from, to - 1);
      if (!value) break;
      if (!value.literal) {
        literalOnly = false;
        if (dependencyFields.includes(name)) item.opaqueLinks = true;
      }
      item.fields.set(name, { from, to: value.to });
      at = value.at;
      if (source[at] === ',') at++;
      else if (at !== to - 1) break;
    }
    if (at !== to - 1 && possibleDependency.test(source.slice(at, to))) item.opaqueLinks = true;
    if (at !== to - 1 || !literalOnly || !item.fields.has('title')) continue;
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

export const citationKey = /^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,255}$/;
const newPrefix = (ref: Resource) => 'bib-new-' + recordId(ref, '').slice(4) + '-';

export function newProjectRecord(ref: Resource, key: string, title: string, type = 'book'): Record {
  if (!citationKey.test(key) || !title.trim()) throw Error('record');
  return { id: newPrefix(ref) + crypto.randomUUID(), title: title.trim(), type, contributors: [],
    identifiers: [{ scheme: 'bibtex', value: key }], status: 'provisional' };
}

const types = new Map(Object.entries({
  book: 'book', 'journal-article': 'article', 'book-chapter': 'incollection', 'conference-paper': 'inproceedings',
  dissertation: 'phdthesis', thesis: 'mastersthesis', report: 'techreport', dataset: 'dataset', software: 'software',
  standard: 'standard', manuscript: 'unpublished', 'web-page': 'online',
}));

function fieldName(property: Property, record: Record, dated = false) {
  if (property === 'containerTitle') {
    if (record.type === 'book-chapter' || record.type === 'conference-paper') return 'booktitle';
    if (!dated) return 'journal';
  }
  if (property === 'issued' && /^\d{4}$/.test(value(record, property))) return 'year';
  return mappings[property][0]!;
}

function serialize(record: Record, key: string, eol: string) {
  const type = types.get(record.type);
  if (!type || !record.title.trim() || record.contributors.some(c => !['author', 'translator', 'editor'].includes(c.role))) {
    throw Error('unsupported new record');
  }
  const fields: string[] = [];
  for (const property of Object.keys(mappings) as Property[]) {
    const next = value(record, property);
    if (next) fields.push('  ' + fieldName(property, record) + ' = {' + literal(next) + '}');
  }
  return '@' + type + '{' + key + ',' + eol + fields.join(',' + eol) + eol + '}' + eol;
}

// Only records actually created on import belong to the archive. A match
// reused from a library, another project or a blocked entry is never deleted.
export function bibliographyChanges(files: LatexFile[], resources: Set<string>, refs: Resource[],
  library: NoteBibliography, ownership: unknown) {
  const owned = new Set<string>(Array.isArray(ownership) && ownership.length <= limit ? ownership : []);
  const renames = new Map<string, string>();
  const deleted = new Set<string>();
  const originals = new Map<string, string>();
  const databases: { ref: Resource; file: LatexFile; items: Entry[]; added: Record[]; records: Record[]; canDelete: (id: string) => boolean }[] = [];
  const reserved = new Map<string, number>();
  let total = 0;
  for (const [i, file] of files.entries()) {
    if (!resources.has(file.name)) continue;
    const ref = refs[i]!;
    const items = entries(file.source, ref);
    const prefix = newPrefix(ref);
    const added = library.records.filter(record => record.id.startsWith(prefix));
    total += items.length + added.length;
    if (total > limit) throw Error('bibliography limit');
    for (const item of items) reserved.set(item.key, (reserved.get(item.key) ?? 0) + 1);
    databases.push({ ref, file, items, added, records: [], canDelete: id => owned.has(id) || id.startsWith(prefix) });
  }
  function reserve(record: Record) {
    const key = library.keys.get(record.id);
    if (!key || !citationKey.test(key) || reserved.has(key)) throw Error('duplicate key');
    reserved.set(key, 1);
    return key;
  }
  for (const db of databases) {
    for (const item of db.items) {
      const id = item.record?.id;
      if (!id || reserved.get(item.key) !== 1) continue;
      const record = library.byId.get(id);
      if (!record) {
        if (owned.has(id)) deleted.add(item.key);
        continue;
      }
      db.records.push(record);
      if (library.keys.get(id) !== item.key) {
        renames.set(item.key, reserve(record));
        originals.set(id, item.key);
      }
    }
    for (const record of db.added) {
      reserve(record);
      db.records.push(record);
    }
  }
  return { databases, renames, deleted, originals };
}

type Changes = ReturnType<typeof bibliographyChanges>;

// Never regenerate the whole database. Preserve ordering, comments, other
// entries, field spelling and the delimiters of existing string fields.
export function updateBibliography(db: Changes['databases'][number], changes: Changes) {
  const { file, ref, items, added } = db;
  const records = new Map(db.records.map(record => [record.id, record]));
  const { source } = file;
  const edits: (Field & { text: string })[] = [];
  const expected = new Map<string, Record>();
  const eol = source.match(/\r\n?|\n/)?.[0] ?? '\n';
  for (const entry of items) {
    if (changes.deleted.has(entry.key)) {
      edits.push({ from: entry.from, to: entry.to, text: '' });
      continue;
    }
    // BibTeX parents and BibLaTeX related-entry lists may refer to a key
    // declared in another resource. Keep the original delimiter and spacing.
    if (changes.renames.size || changes.deleted.size) {
      if (entry.opaqueLinks) throw Error('computed dependency');
      for (const field of dependencyFields) {
        const span = entry.fields.get(field);
        if (!span) continue;
        const raw = source.slice(span.from, span.to);
        if (!/^(?:\{[A-Za-z0-9._:/+,\s-]*\}|"[A-Za-z0-9._:/+,\s-]*"|\d+)$/.test(raw)) throw Error('computed dependency');
        const text = raw.replace(/[A-Za-z0-9][A-Za-z0-9._:/+-]*/g, key => {
          if (changes.deleted.has(key)) throw Error('referenced entry');
          return changes.renames.get(key) ?? key;
        });
        if (text !== raw) edits.push({ ...span, text: /^\d+$/.test(raw) && !/^\d+$/.test(text) ? '{' + text + '}' : text });
      }
    }
    const before = entry.record;
    if (!before) continue;
    const after = records.get(before.id);
    if (!after) continue;
    const key = changes.renames.get(entry.key) ?? entry.key;
    if (getBibliographicIdentifier(after, 'bibtex') !== key || before.type !== after.type || !after.title.trim()) throw Error('record identity');
    if (key !== entry.key) {
      const from = entry.keyFrom;
      if (from < entry.from || from >= entry.to) throw Error('record key');
      edits.push({ from, to: from + entry.key.length, text: key });
      expected.set(key, after);
    }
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
        const name = fieldName(property, after, entry.fields.has('date'));
        add.push(name + ' = {' + encoded + '}');
      }
      expected.set(key, after);
    }
    if (add.length) {
      const at = entry.to - 1;
      const comma = source.slice(entry.from, at).trimEnd().endsWith(',') ? '' : ',';
      edits.push({ from: at, to: at, text: comma + eol + '  ' + add.join(',' + eol + '  ') + eol });
    }
  }
  for (const record of added) {
    const key = getBibliographicIdentifier(record, 'bibtex')!;
    const prefix = source && !source.endsWith('\n') && !source.endsWith('\r') ? eol : '';
    edits.push({ from: source.length, to: source.length, text: prefix + serialize(record, key, eol) });
    expected.set(key, record);
  }
  if (!edits.length) return file;
  let output = '', cursor = 0;
  for (const edit of edits.sort((a, b) => a.from - b.from)) {
    if (edit.from < cursor) throw Error('overlap');
    output += source.slice(cursor, edit.from) + edit.text;
    cursor = edit.to;
  }
  output += source.slice(cursor);
  for (const { record, key } of entries(output, ref)) {
    if (!record) continue;
    const wanted = expected.get(key);
    if (!wanted) continue;
    if (record.type !== wanted.type) throw Error('record type');
    for (const property of Object.keys(mappings) as Property[]) {
      if (value(wanted, property) !== value(record, property)) throw Error('bibliography replay');
    }
    expected.delete(key);
  }
  if (expected.size) throw Error('lost record');
  return { name: file.name, source: output };
}
