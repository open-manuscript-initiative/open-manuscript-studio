import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { z } from 'zod';
import { fetchPinnedPublicUrl } from '../../cloud/security/connectionPinnedHttp.js';

const path = z.string().max(250).regex(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/);
const fields = ['id', 'title', 'subtitle', 'type', 'author', 'editor', 'translator', 'issued',
  'container-title', 'publisher', 'publisher-place', 'volume', 'issue', 'page', 'language',
  'DOI', 'ISBN', 'ISSN', 'PMID', 'PMCID', 'URL'] as const;

// This is an operator-supplied mapping, not a hard-coded vendor wire format.
const profileSchema = z.strictObject({
  url: z.string().url().max(2048),
  auth: z.enum(['bearer', 'x-api-key']),
  items: path.optional(),
  fields: z.partialRecord(z.enum(fields), path).default({}),
  types: z.record(z.string().max(80), z.string().max(80)).default({}),
  pagination: z.strictObject({
    next: path, param: z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/),
  }).optional(),
});
type Profile = z.infer<typeof profileSchema>;

export function readCubeProfile(raw?: string): Profile | null {
  if (!raw) return null;
  try {
    const profile = profileSchema.parse(JSON.parse(raw));
    const url = new URL(profile.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
        isIP(url.hostname.replace(/^\[|\]$/g, '')) || !url.hostname.includes('.') ||
        [...url.searchParams.keys()].some(key => /token|secret|password|api[-_]?key|signature/i.test(key))) return null;
    return profile;
  } catch {
    return null;
  }
}

function digest(parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export function endpointBinding(profile: Profile) {
  return digest([profile.url, profile.auth]);
}

function at(value: unknown, key?: string): unknown {
  if (!key) return value;
  for (const part of key.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

function scalar(value: unknown, limit = 2048) {
  const text = typeof value === 'string' ? value.trim() :
    typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : '';
  if (text.length > limit) throw new Error('Field limit');
  return text;
}

function names(value: unknown) {
  const people = Array.isArray(value) ? value : [value];
  if (people.length > 500) throw new Error('Contributor limit');
  return people.flatMap(person => {
    const literal = scalar(person) || scalar(at(person, 'literal')) || scalar(at(person, 'name'));
    const given = scalar(at(person, 'given')) || scalar(at(person, 'givenName')) || scalar(at(person, 'firstName'));
    const family = scalar(at(person, 'family')) || scalar(at(person, 'familyName')) || scalar(at(person, 'lastName'));
    return literal || given || family ? [{ literal, given, family }] : [];
  });
}

function mapRecord(raw: unknown, profile: Profile, scope: string) {
  const item: Record<string, unknown> = {};
  for (const field of fields) {
    const value = at(raw, profile.fields[field] ?? field);
    if (value == null) continue;
    if (field === 'author' || field === 'editor' || field === 'translator') {
      item[field] = names(value);
    } else if (field === 'issued') {
      const date = scalar(value) || scalar(at(value, 'raw'));
      const parts = at(value, 'date-parts.0');
      if (date) item.issued = { raw: date };
      else if (Array.isArray(parts) && parts.length <= 3 && parts.every(Number.isSafeInteger)) {
        item.issued = { 'date-parts': [parts] };
      }
    } else {
      const text = scalar(value, field === 'title' ? 8192 : 2048);
      if (!text) continue;
      if (field === 'id') item.id = digest([scope, text]);
      else if (field === 'type') item.type = Object.hasOwn(profile.types, text) ? profile.types[text] : text;
      else if (field === 'URL') {
        if (!URL.canParse(text)) continue;
        const url = new URL(text);
        if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash &&
          !/(^|\.)(readcube\.com|papersapp\.com)\.?$/i.test(url.hostname)) item.URL = url.href;
      } else item[field] = text;
    }
  }
  if (!item.id || !item.title) throw new Error('Missing required metadata');
  return item;
}

async function readPage(response: Response, budget: { left: number }) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > budget.left ||
      !/^application\/(?:[\w.+-]+\+)?json\b/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    throw new Error('Invalid library response');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      budget.left -= value.byteLength;
      if (budget.left < 0) {
        await reader.cancel();
        throw new Error('Library size limit');
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } finally {
    reader.releaseLock();
  }
}

export class ReadCubeDenied extends Error {}

export async function fetchReadCubeLibrary(profile: Profile, userId: string, key: string, transport = fetchPinnedPublicUrl) {
  if (!/^[\x21-\x7e]{1,8192}$/.test(key)) throw new ReadCubeDenied();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (profile.auth === 'bearer') headers.Authorization = 'Bearer ' + key;
  else headers['X-API-Key'] = key;
  const signal = AbortSignal.timeout(30000);
  const scope = digest([userId, endpointBinding(profile)]);
  const budget = { left: 16 * 1024 * 1024 };
  const cursors = new Set<string>();
  const records = new Map<unknown, Record<string, unknown>>();
  let url = new URL(profile.url);
  for (let page = 0; page < 50; page++) {
    const response = await transport(url, { method: 'GET', headers, redirect: 'error', signal });
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel();
      throw new ReadCubeDenied();
    }
    const payload = await readPage(response, budget);
    const rows = at(payload, profile.items);
    if (!Array.isArray(rows) || records.size + rows.length > 10000) throw new Error('Invalid collection');
    for (const raw of rows) {
      const item = mapRecord(raw, profile, scope);
      if (records.has(item.id)) throw new Error('Duplicate source ID');
      records.set(item.id, item);
    }
    if (!profile.pagination) break;
    const next = at(payload, profile.pagination.next);
    if (next == null || next === '' || next === false) break;
    const cursor = scalar(next);
    if (!cursor || cursors.has(cursor) || page === 49) throw new Error('Invalid pagination');
    cursors.add(cursor);
    url = new URL(profile.url);
    url.searchParams.set(profile.pagination.param, cursor);
  }
  return [...records.values()];
}
