import { readBoundedResponseBlob } from '../../../services/boundedResponseBlob';
import { toolRuntimes } from '../../../model/runRecord';
import { validInputs, validProjectPath, type CodeLanguage } from '../../../model/codeFiles';
import { withinBudget, type ProjectFile } from '../checks/project';
import { decodeResult, maxSource } from './protocol';
import type { LocalOutcome } from './localRun';

export const compiledLanguages = [...toolRuntimes.keys()];
export type Pairing = { key: string; compilers: string[]; servers: string[]; projectServers?: string[]; typeServers?: string[]; typePackages?: boolean };
export type Toolchain = { pairing: Pairing; files: ProjectFile[]; lsp: boolean };
const endpoint = 'http://127.0.0.1:39761/v1';
type Reply = Record<string, unknown>;

// This address cannot be supplied by a document, restored preference or server.
// No redirect, ambient credentials, manuscript identifiers or result objects.
async function request(key: string, message: object, signal: AbortSignal): Promise<Reply> {
  if (!/^[0-9a-f]{64}$/.test(key)) throw Error('Invalid pairing key');
  const body = JSON.stringify(message);
  if (new TextEncoder().encode(body).length > 6 * 1024 * 1024) throw Error('Request too large');
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(50000)]);
  const response = await fetch(endpoint, { method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
    referrerPolicy: 'no-referrer', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    signal: bounded, body });
  if (!response.ok) throw Error('Toolchain unavailable');
  const data = JSON.parse(await (await readBoundedResponseBlob(response, 512 * 1024, bounded)).text());
  if (!data || typeof data !== 'object') throw Error('Invalid tool response');
  return data;
}

export async function connectTools(key: string, signal: AbortSignal): Promise<Pairing> {
  const { version, servers, compilers, projectServers = [], typeServers = [], typePackages = false } = await request(key, { action: 'probe' }, signal);
  const valid = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 64 &&
    value.every(id => typeof id === 'string' && /^[a-z0-9]{1,32}$/.test(id));
  if (version !== 1 || typeof typePackages !== 'boolean' || !valid(servers) || !valid(compilers) || !valid(projectServers) ||
      !projectServers.every(id => servers.includes(id)) || !valid(typeServers) ||
      !typeServers.every(id => projectServers.includes(id))) throw Error('Incompatible toolchain');
  // Older images still support the original four languages. Never send a run
  // to an image that did not advertise the active language during pairing.
  return { key, servers, projectServers, typeServers, typePackages, compilers: compiledLanguages.filter(id => compilers.includes(id)) };
}

export function sources(files: ProjectFile[]) {
  const seen = new Set<string>();
  if (!withinBudget(files) || !validInputs(files.map(file => file.name))) return;
  for (const { name, source } of files) {
    const path = name.normalize();
    if (!validProjectPath(name) || seen.has(path) || source.includes('\0') ||
        source.length > maxSource || new TextEncoder().encode(source).length > maxSource) return;
    seen.add(path);
  }
  return files.map(({ name, source }) => ({ name, source }));
}

export async function runTools(tools: Toolchain, language: CodeLanguage, signal: AbortSignal): Promise<LocalOutcome> {
  const files = sources(tools.files);
  if (!files) return { status: 'tooLarge' };
  if (!compiledLanguages.includes(language) || !tools.pairing.compilers.includes(language) || tools.files[0]?.language !== language) return { status: 'unavailable' };
  const response = await request(tools.pairing.key, { action: 'run', language, files }, signal);
  if (response.status === 'timeout') return { status: 'timeout' };
  const result = decodeResult(response);
  if (!result) return { status: 'unavailable' };
  // Record exactly the additional files exposed to the guest, including headers.
  return { status: result.status, output: result.output,
    ...(result.status === 'done' && files.length > 1 && { inputs: files.slice(1).map(file => file.name) }) };
}

async function lsp(tools: Toolchain, action: 'complete' | 'inspect', position: number, signal: AbortSignal) {
  const files = sources(tools.files);
  const language = tools.files[0]?.language;
  if (!files || !language || !tools.pairing.servers.includes(language) || !Number.isSafeInteger(position) ||
      position < 0 || position > files[0]!.source.length) throw Error('Invalid request');
  const data = await request(tools.pairing.key, { action, language, files, position }, signal);
  if (data.status !== 'done') throw Error('Language server unavailable');
  return data;
}

export async function completeTools(tools: Toolchain, position: number, signal: AbortSignal) {
  const { items } = await lsp(tools, 'complete', position, signal);
  if (!Array.isArray(items) || items.length > 128) return [];
  return items.flatMap(item => {
    if (!item || typeof item.label !== 'string' || !item.label || item.label.length > 128 ||
        typeof item.detail !== 'string' || item.detail.length > 192 || typeof item.insert !== 'string' ||
        !item.insert || item.insert.length > 256 || /[\p{Cc}]/u.test(item.label + item.insert)) return [];
    return [{ label: String(item.label), detail: 'LSP · ' + item.detail, apply: String(item.insert), boost: 10 }];
  });
}

export function lspOffset(text: string, point?: { line: number; character: number }) {
  if (!point || !Number.isSafeInteger(point.line) || !Number.isSafeInteger(point.character) ||
      point.line < 0 || point.character < 0) return;
  let start = 0;
  for (let i = 0; i < point.line; i++) {
    start = text.indexOf('\n', start) + 1;
    if (!start) return;
  }
  const end = text.indexOf('\n', start);
  const offset = start + point.character;
  if (offset > (end < 0 ? text.length : end) || /[\uDC00-\uDFFF]/.test(text.charAt(offset))) return;
  return offset;
}

export async function inspectTools(tools: Toolchain, position: number, signal: AbortSignal) {
  const data = await lsp(tools, 'inspect', position, signal);
  const links: { index: number; offset: number; line: number; label: string }[] = [];
  for (const kind of ['definitions', 'diagnostics'] as const) {
    const rows = data[kind];
    if (!Array.isArray(rows) || rows.length > 64) throw Error('Invalid LSP result');
    for (const row of rows) {
      if (!row) continue;
      const index = kind === 'definitions' ? row.index : 0;
      if (!Number.isInteger(index) || !tools.files[index]) continue;
      const offset = lspOffset(tools.files[index]!.source, row.position);
      if (offset === undefined) continue;
      const label = kind === 'definitions' ? tools.files[index]!.name : row.message;
      if (typeof label === 'string') links.push({ index, offset, line: row.position.line + 1, label: label.slice(0, 512) });
    }
  }
  return { hover: typeof data.hover === 'string' ? data.hover.slice(0, 4096) : '', links };
}
