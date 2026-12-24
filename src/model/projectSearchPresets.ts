import type { FindOptions } from './projectSearch';
import { searchScope, type SearchScope } from './projectSearchScope';

type Preset = { name: string; filters: Required<SearchScope>; find?: Pick<FindOptions, 'query' | 'exact' | 'word' | 'regex'> };
export type SearchPresets = { raw: string | null; entries: Preset[] };
export const presetLimit = 24;

function text(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256 && !/[\0\r\n]/u.test(value);
}

// Copy only the search fields. A filter-only preset never records the query.
// Replacement text, selected matches and source buffers are always transient.
export function makePreset(name: string, options: FindOptions, onlyFilters: boolean): Preset {
  const { scope = 'project', include = '', exclude = '', query, exact, word, regex = false } = options;
  const preset: Preset = { name: name.trim().normalize(), filters: { scope, include, exclude } };
  if (!onlyFilters) preset.find = { query, exact, word, regex };
  return preset;
}

export function recallPreset(preset: Preset, current: FindOptions): FindOptions {
  return { ...current, ...preset.filters, ...preset.find };
}

export function readPresets(raw: string | null): SearchPresets | undefined {
  if (raw === null) return { raw, entries: [] };
  if (raw.length > 65536) return;
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data) || data.length > presetLimit) return;
    const entries: Preset[] = [];
    const names = new Set<string>();
    for (const item of data) {
      if (!item || typeof item !== 'object' || !item.filters || !text(item.name)) return;
      const name = item.name.trim().normalize();
      const key = name.toLowerCase();
      if (!name || name.length > 64 || names.has(key)) return;
      names.add(key);
      const { scope, include, exclude } = item.filters;
      if (!['project', 'open', 'current'].includes(scope) || !text(include) || !text(exclude) ||
          !searchScope([], { scope, include, exclude }, [])) return;
      const preset: Preset = { name, filters: { scope, include, exclude } };
      if (item.find !== undefined) {
        const { query, exact, word, regex } = item.find;
        if (typeof query !== 'string' || !query || query.length > 256 || /[\0\r]/.test(query) || typeof exact !== 'boolean' || typeof word !== 'boolean' || typeof regex !== 'boolean') return;
        preset.find = { query, exact, word, regex };
      }
      entries.push(preset);
    }
    return { raw, entries };
  } catch { return; }
}

export function loadPresets(key: string) {
  try { return readPresets(localStorage.getItem(key)); } catch { return; }
}

export function writePresets(key: string, original: SearchPresets, entries: Preset[]) {
  const next = readPresets(entries.length ? JSON.stringify(entries) : null);
  if (!next) return 'invalidName';
  try {
    if (localStorage.getItem(key) !== original.raw) return 'conflict';
    if (next.raw === null) localStorage.removeItem(key);
    else localStorage.setItem(key, next.raw);
    return next;
  } catch { return 'unavailable'; }
}
