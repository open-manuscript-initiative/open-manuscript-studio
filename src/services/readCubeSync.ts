import { getBibliographicIdentifier, normalizeDoi } from '../model/citations';
import type { OmiBibliographicRecord as Record } from '../types/omi';
import { parseReferenceInterchange } from './referenceInterchange';

const scheme = 'readcube';
const source = (record: Record) => getBibliographicIdentifier(record, scheme);
const doi = (record: Record) => normalizeDoi(getBibliographicIdentifier(record, 'doi') ?? '').toLowerCase();

export function readCubeRecords(items: unknown[]): Record[] {
  if (!Array.isArray(items)) throw new Error('Invalid collection');
  const result = parseReferenceInterchange(JSON.stringify(items), 'csl-json');
  if (result.issues.length || result.records.length !== items.length) throw new Error('Incomplete collection');
  const ids = new Set<string>();
  for (const record of result.records) {
    const id = getBibliographicIdentifier(record, 'csl');
    if (!id || !/^[a-f0-9]{64}$/.test(id) || ids.has(id)) throw new Error('Invalid source ID');
    ids.add(id);
    record.identifiers = record.identifiers.map(value => value.scheme === 'csl' ? { scheme, value: id } : value);
  }
  return result.records;
}

export interface ReadCubeChange {
  kind: 'new' | 'update' | 'unchanged' | 'conflict';
  before?: Record;
  record: Record;
}

function index(records: readonly Record[], key: (record: Record) => string | undefined) {
  const byKey = new Map<string, Record | null>();
  for (const record of records) {
    const value = key(record);
    if (value) byKey.set(value, byKey.has(value) ? null : record);
  }
  return byKey;
}

function merge(existing: Record, incoming: Record): Record {
  // Retain local-only fields, contributor roles and identifiers the provider did not supply.
  const next = { ...existing };
  for (const key of ['title', 'subtitle', 'issued', 'containerTitle', 'publisher', 'place', 'volume',
    'issue', 'pages', 'language', 'url'] as const) {
    if (incoming[key]) next[key] = incoming[key];
  }
  if (incoming.type !== 'archival-source') next.type = incoming.type;
  const roles = new Set(incoming.contributors.map(c => c.role));
  const people = [...incoming.contributors, ...existing.contributors.filter(c => !roles.has(c.role))];
  next.contributors = people.map((c, i) => {
    const old = existing.contributors[i];
    return old && old.role === c.role && old.givenName === c.givenName &&
      old.familyName === c.familyName && old.literalName === c.literalName ? old : c;
  });
  next.identifiers = [...existing.identifiers];
  for (const id of incoming.identifiers) {
    const position = next.identifiers.findIndex(other => other.scheme === id.scheme);
    if (position === -1) next.identifiers.push(id);
    else if (id.scheme !== 'doi' && next.identifiers[position].value !== id.value) next.identifiers[position] = id;
  }
  return next;
}

export function previewReadCubeSync(local: readonly Record[], remote: readonly Record[]): ReadCubeChange[] {
  const byId = index(local, source);
  const byDoi = index(local, doi);
  const remoteDoi = index(remote, doi);
  return remote.map(record => {
    const linked = byId.get(source(record)!);
    const match = byDoi.get(doi(record));
    const before = linked ?? match;
    if (linked === null || match === null || remoteDoi.get(doi(record)) === null ||
        (linked && match && linked !== match) ||
        (before && source(before) && source(before) !== source(record)) ||
        (before && doi(before) && doi(record) && doi(before) !== doi(record))) {
      return { kind: 'conflict', record };
    }
    if (!before) return { kind: 'new', record };
    const next = merge(before, record);
    if (JSON.stringify(before) === JSON.stringify(next)) return { kind: 'unchanged', before, record: next };
    return { kind: 'update', before, record: next };
  });
}
