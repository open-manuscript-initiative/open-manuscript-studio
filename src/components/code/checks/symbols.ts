import type { RenamePlan } from './symbolRename';
import { hitLimit, type SearchReport } from '../../../model/projectSearch';
import type { ProjectFile } from './project';

export type SymbolRequest = { files: ProjectFile[]; position: number; } & ({ mode: 'definition' | 'references' | 'complete' | 'signature' | 'info' } | { mode: 'rename'; next: string });
export type SignatureHint = { origin?: { index: number; from: number }; separator?: ' '; prefix: string; parameters: string[]; suffix: string; active: number; documentation: string };
export type Help = { hint: SignatureHint; overloads?: SignatureHint[] };
export const maxSignatures = 12;

function validHint(hint: unknown): hint is SignatureHint {
  if (!hint || typeof hint !== 'object') return false;
  const { prefix, suffix, documentation, parameters, active } = hint as SignatureHint;
  return ((hint as SignatureHint).separator === undefined || (hint as SignatureHint).separator === ' ') &&
    [prefix, suffix, documentation].every(s => typeof s === 'string' && s.length <= 2048) &&
    Array.isArray(parameters) && parameters.length <= 64 &&
    parameters.every(s => typeof s === 'string' && s.length <= 512) &&
    Number.isInteger(active) && active >= -1 && active <= 64;
}

export function signatureList(items: SignatureHint[]): Help | undefined {
  const [hint, ...overloads] = items.filter(validHint).slice(0, maxSignatures);
  return hint ? { hint, ...(overloads.length && { overloads }) } : undefined;
}

export type WebOptions = { from: number; to: number; options: { label: string; index: number }[] };
export function readWebOptions(data: unknown, { files, position }: SymbolRequest): WebOptions | undefined {
  if (!data || typeof data !== 'object' || !files[0]) return;
  const { from, to, options } = data as WebOptions;
  const latex = files[0].language === 'latex';
  const token = latex ? /^[\p{L}\p{M}\p{N}_:./*+@-]*$/u : /^[\p{L}\p{M}\p{N}_. /-]*$/u;
  const label = latex ? /^[\p{L}\p{M}\p{N}_:./*+@-]{1,200}$/u : /^[\p{L}\p{M}\p{N}_./-]{1,255}$/u;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from > position || to < position ||
      to > files[0].source.length || to - from > 255 || !token.test(files[0].source.slice(from, to)) ||
      !Array.isArray(options) || options.length > hitLimit || !options.every(item => item &&
        Number.isInteger(item.index) && files[item.index] && typeof item.label === 'string' &&
        label.test(item.label))) return;
  return { from, to, options };
}

export type Suggestions = { names: string[] };
export function readSymbols(data: unknown, request: SymbolRequest): SearchReport | Suggestions | RenamePlan | Help | undefined {
  if (!data || typeof data !== 'object') return;
  if (request.mode === 'signature' || request.mode === 'info') {
    const { hint, overloads } = data as Partial<Help>;
    const valid = (item: unknown): item is SignatureHint => {
      if (!validHint(item)) return false;
      const at = item.origin;
      return at === undefined || (!!at && Number.isInteger(at.index) && !!request.files[at.index] &&
        Number.isSafeInteger(at.from) && at.from >= 0 && at.from < request.files[at.index]!.source.length);
    };
    if (!valid(hint) || (overloads !== undefined && (!Array.isArray(overloads) ||
        overloads.length >= maxSignatures || !overloads.every(valid)))) return;
    return { hint, ...(overloads && { overloads }) };
  }
  if (request.mode === 'rename') {
    if (!('edits' in data) || !Array.isArray(data.edits) || !data.edits.length || data.edits.length > hitLimit) return;
    for (const edit of data.edits) {
      if (!edit || !Number.isInteger(edit.index) || !request.files[edit.index] || !Number.isInteger(edit.from) ||
          !Number.isInteger(edit.to) || edit.from < 0 || edit.to <= edit.from || edit.to > request.files[edit.index]!.source.length ||
          typeof edit.after !== 'string' || !edit.after.includes(request.next) || edit.after.length > 1024) return;
    }
    return { edits: data.edits };
  }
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
