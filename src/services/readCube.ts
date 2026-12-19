import {
  createBibliographicRecord, formatBibliographyEntry, getBibliographicIdentifier, normalizeDoi,
} from '../model/citations';
import { parseDelimited } from '../modules/statistical-analysis/model';
import type { OmiBibliographicRecord } from '../types/omi';
import { interchangeContributor, parseReferenceInterchange } from './referenceInterchange';

export const READCUBE_MAX_BYTES = 16 * 1024 * 1024;

export interface ReadCubeItem {
  record: OmiBibliographicRecord;
  libraryUrl?: string;
  searchText: string;
}

export interface ReadCubeLibrary {
  items: ReadCubeItem[];
  skipped: number;
}

function safeUrl(raw: string | undefined, library = false): string | undefined {
  if (!raw) return;
  try {
    const url = new URL(raw);
    if (url.username || url.password || !['https:', 'http:'].includes(url.protocol)) return;
    const provider = /(^|\.)(readcube\.com|papersapp\.com)$/i.test(url.hostname);
    if (library) return provider && url.protocol === 'https:' && !url.port ? url.href : undefined;
    // Private library links belong only in the local preview.
    return provider ? undefined : url.href;
  } catch {
    return;
  }
}

function searchable(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function searchReadCube(items: ReadCubeItem[], query: string) {
  const words = searchable(query).trim().split(/\s+/).filter(Boolean);
  return words.length ? items.filter(item => words.every(word => item.searchText.includes(word))) : items;
}

function itemFor(source: OmiBibliographicRecord, libraryUrl?: string): ReadCubeItem {
  const record = {
    ...source, url: safeUrl(source.url),
    identifiers: source.identifiers.filter(id => id.scheme !== 'url' || safeUrl(id.value)),
  };
  return {
    record, libraryUrl: safeUrl(libraryUrl ?? source.url, true),
    searchText: searchable([formatBibliographyEntry(record), ...record.identifiers.map(id => id.value),
      ...record.contributors.flatMap(c => [c.familyName, c.givenName, c.literalName])].join(' ')),
  };
}

const csvTypes = new Map([
  ['article', 'journal-article'], ['journalarticle', 'journal-article'], ['journal', 'journal-article'],
  ['book', 'book'], ['bookchapter', 'book-chapter'], ['chapter', 'book-chapter'],
  ['conferencepaper', 'conference-paper'], ['conferenceproceedings', 'conference-paper'],
  ['report', 'report'], ['thesis', 'thesis'], ['dissertation', 'dissertation'], ['preprint', 'preprint'],
  ['dataset', 'dataset'], ['webpage', 'web-page'], ['website', 'web-page'], ['manuscript', 'manuscript'],
]);

function parseReadCubeCsv(text: string): ReadCubeLibrary {
  const table = parseDelimited(text, ',');
  if (!table) throw new Error('Invalid ReadCube CSV');
  const keys = new Map(table.columns.map((name, index) => [name.toLowerCase().replace(/[^a-z0-9]/g, ''), index]));
  const items: ReadCubeItem[] = [];
  for (const row of table.rows) {
    const field = (...names: string[]) => names.map(name => row[keys.get(name) ?? -1]?.trim()).find(Boolean);
    const title = field('title', 'articletitle');
    if (!title) continue;
    const people = (role: 'author' | 'editor') =>
      (field(role + 's', role) ?? '').split(/[;|]/).filter(name => name.trim())
        .map(name => interchangeContributor(role, name));
    const identifiers = ['doi', 'pmid', 'pmcid', 'isbn', 'issn', 'arxiv'].flatMap(scheme => {
      const value = scheme === 'doi' ? normalizeDoi(field('doi') ?? '') : field(scheme);
      return value ? [{ scheme, value }] : [];
    });
    const kind = field('type', 'publicationtype', 'referencetype', 'documenttype');
    const containerTitle = field('journal', 'journaltitle', 'journalname', 'publication', 'publicationtitle', 'booktitle', 'source', 'containertitle');
    const type = csvTypes.get(kind?.toLowerCase().replace(/[^a-z]/g, '') ?? '')
      ?? (containerTitle ? 'journal-article' : 'archival-source');
    const record = createBibliographicRecord({
      type, title, subtitle: field('subtitle'), containerTitle, identifiers,
      contributors: [...people('author'), ...people('editor')],
      issued: field('year', 'publicationyear', 'publicationdate', 'published', 'publishedyear', 'date'),
      publisher: field('publisher'), place: field('place', 'city', 'publisherplace'),
      volume: field('volume'), issue: field('issue', 'number'), language: field('language'),
      pages: field('pages', 'page', 'pagerange') ?? [field('startpage'), field('endpage')].filter(Boolean).join('-'),
      url: safeUrl(field('url', 'articleurl')),
    });
    items.push(itemFor({ ...record, status: 'resolved' }, field('libraryurl')));
  }
  return { items, skipped: table.rows.length - items.length };
}

export function parseReadCubeLibrary(content: string, fileName: string): ReadCubeLibrary {
  const text = content.replace(/^\uFEFF/, '');
  if (/\.csv$/i.test(fileName)) return parseReadCubeCsv(text);
  if (!/\.(ris|bib|bibtex)$/i.test(fileName)) throw new Error('Unsupported ReadCube file');
  const parsed = parseReferenceInterchange(text, undefined, fileName);
  return { items: parsed.records.map(record => itemFor(record)), skipped: parsed.issues.length };
}

const risTypes = new Map([
  ['journal-article', 'JOUR'], ['book', 'BOOK'], ['book-chapter', 'CHAP'],
  ['conference-paper', 'CPAPER'], ['thesis', 'THES'], ['dissertation', 'THES'],
  ['report', 'RPRT'], ['dataset', 'DATA'], ['software', 'COMP'], ['standard', 'STAND'],
  ['preprint', 'UNPB'], ['manuscript', 'UNPB'], ['web-page', 'ELEC'],
]);

// Only bibliographic metadata is transferable. Never emit attachment paths or private identifiers.
export function exportReadCubeRis(records: readonly OmiBibliographicRecord[]): string {
  const lines: string[] = [];
  function add(tag: string, value?: string) {
    const clean = value?.replace(/\s+/gu, ' ').trim();
    if (clean) lines.push(`${tag}  - ${clean}`);
  }
  for (const record of records) {
    add('TY', risTypes.get(record.type) ?? 'GEN');
    add('TI', [record.title, record.subtitle].filter(Boolean).join(': '));
    for (const person of record.contributors) {
      const tag = person.role === 'author' ? 'AU' : person.role === 'editor' ? 'ED' : person.role === 'translator' ? 'A4' : 'A3';
      add(tag, person.literalName || [person.familyName, person.givenName].filter(Boolean).join(', '));
    }
    add(record.type === 'journal-article' ? 'JO' : 'T2', record.containerTitle);
    add('PY', record.issued);
    add('PB', record.publisher);
    add('CY', record.place);
    add('VL', record.volume);
    add('IS', record.issue);
    const range = record.pages?.match(/^(\w+)\s*[-–—]\s*(\w+)$/);
    add('SP', range?.[1] ?? record.pages);
    add('EP', range?.[2]);
    add('LA', record.language);
    add('DO', normalizeDoi(getBibliographicIdentifier(record, 'doi') ?? ''));
    for (const id of record.identifiers) {
      if (/^(isbn|issn)$/i.test(id.scheme)) add('SN', id.value);
    }
    const pmid = getBibliographicIdentifier(record, 'pmid');
    if (pmid && /^\d+$/.test(pmid)) {
      add('DB', 'PubMed');
      add('AN', pmid);
    }
    add('UR', safeUrl(record.url ?? getBibliographicIdentifier(record, 'url')));
    add('Y2', record.accessed);
    lines.push('ER  -', '');
  }
  return lines.join('\r\n');
}
