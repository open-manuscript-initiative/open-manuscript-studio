import { hitLimit, type FindOptions, type Location, type SearchReport } from './projectSearch';

export type PatternRequest = { sources: string[]; options: FindOptions; page?: number };
type Span = [number, number] | undefined;
export type Captures = { positional: Span[]; named: [string, Span][] };
export type PatternResult = SearchReport | 'invalid' | 'timeout';

// Only called by the disposable search worker. Store offsets instead of
// repeated captured strings, including captures in lookarounds.
export function matchPattern({ sources, options, page = 0 }: PatternRequest): PatternResult {
  let skip = page * hitLimit;
  const hits: Location[] = [];
  if (!options.query) return { hits, truncated: false };
  if (options.query.length > 256) return 'invalid';
  const word = '[\\p{ID_Continue}$]';
  let pattern: RegExp;
  try {
    const body = options.word ? '(?<!' + word + ')(?:' + options.query + ')(?!' + word + ')' : options.query;
    pattern = new RegExp(body, options.exact ? 'dgmu' : 'dgimu');
  } catch { return 'invalid'; }
  for (const [index, source] of sources.entries()) {
    for (const m of source.matchAll(pattern)) {
      if (skip > 0) { skip--; continue; }
      if (hits.length >= hitLimit) return { hits, truncated: true };
      const positional = m.indices;
      if (!positional || positional.length > 33) return 'invalid';
      hits.push({ index, from: m.index, to: m.index + m[0].length,
        captures: { positional: [...positional], named: Object.entries(positional.groups ?? {}) } });
    }
  }
  return { hits, truncated: false };
}

export function readPattern(data: unknown, sources: string[]): PatternResult | undefined {
  if (data === 'invalid') return data;
  if (!data || typeof data !== 'object') return;
  const { hits, truncated } = data as SearchReport;
  if (!Array.isArray(hits) || hits.length > hitLimit || typeof truncated !== 'boolean') return;
  for (const hit of hits) {
    if (!hit || typeof hit !== 'object') return;
    const { index, from, to, captures } = hit;
    if (!Number.isInteger(index) || sources[index] === undefined || !captures) return;
    const valid = (pair: Span) => pair === undefined || (Array.isArray(pair) && pair.length === 2 &&
      pair.every(Number.isSafeInteger) && pair[0] >= 0 && pair[1] >= pair[0] && pair[1] <= sources[index]!.length);
    const { positional, named } = captures;
    if (!Array.isArray(positional) || positional.length > 33 || !positional.every(valid) ||
        !positional[0] || positional[0][0] !== from || positional[0][1] !== to ||
        !Array.isArray(named) || named.length > 32 || !named.every(p => Array.isArray(p) && p.length === 2 &&
          typeof p[0] === 'string' && valid(p[1]))) return;
  }
  return { hits, truncated };
}

// Expand only explicitly supported tokens. Never interpret expressions.
export function substitution(source: string, hit: Location, template: string) {
  if (!hit.captures) return template;
  const { positional, named } = hit.captures;
  const labels = new Map(named);
  let result = '', offset = 0;
  for (const m of template.matchAll(/\$(\$|&|\d{1,2}|<([^>]+)>)/gu)) {
    result += template.slice(offset, m.index);
    const token = m[1]!;
    if (token === '$') result += '$';
    else {
      const group = token === '&' ? 0 : Number(token);
      if (m[2] ? !labels.has(m[2]) : group >= positional.length) return;
      const span = m[2] ? labels.get(m[2]) : positional[group];
      if (span) {
        if (result.length + span[1] - span[0] > 1024) return;
        result += source.slice(...span);
      }
    }
    offset = m.index + m[0].length;
  }
  result += template.slice(offset);
  return result.length <= 1024 ? result : undefined;
}
