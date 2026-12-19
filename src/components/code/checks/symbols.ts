import { hitLimit, type SearchReport } from '../../../model/projectSearch';
import type { ProjectFile } from './project';

export type SymbolRequest = { files: ProjectFile[]; position: number; mode: 'definition' | 'references' | 'complete' };
export type Suggestions = { names: string[] };
export function readSymbols(data: unknown, request: SymbolRequest): SearchReport | Suggestions | undefined {
  if (!data || typeof data !== 'object') return;
  if (request.mode === 'complete') {
    if ('names' in data && Array.isArray(data.names) && data.names.length <= hitLimit &&
        data.names.every(item => typeof item === 'string' && item.length <= 128)) return { names: data.names };
    return;
  }
  if (!('hits' in data) || !Array.isArray(data.hits) || data.hits.length > hitLimit ||
      !('truncated' in data) || typeof data.truncated !== 'boolean') return;
  for (const hit of data.hits) {
    if (!hit || !Number.isInteger(hit.index) || !request.files[hit.index] || !Number.isInteger(hit.from) ||
        !Number.isInteger(hit.to) || hit.from < 0 || hit.to < hit.from || hit.to > request.files[hit.index]!.source.length) return;
  }
  return { hits: data.hits, truncated: data.truncated };
}
