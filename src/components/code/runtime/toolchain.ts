import { debugModes } from '../../../../scripts/code-tools/debug-modes.mjs';
import { terminalFiles } from './terminalFiles';
import { privateLatexSource } from '../../../../scripts/code-tools/privateArchive.mjs';
import { importLanguages } from '../../../../scripts/code-tools/importNames.mjs';
import type { ImportRun } from './importSamples';
import { readBoundedResponseBlob } from '../../../services/boundedResponseBlob';
import { checkedRename, renameLanguages, validRename } from '../../../../scripts/code-tools/project-lsp/rename.mjs';
import { packageLanguages } from '../../../../scripts/code-tools/project-lsp/packages.mjs';
import { toolRuntimes, validToolImage } from '../../../model/runRecord';
import { validInputs, validProjectPath, type CodeLanguage } from '../../../model/codeFiles';
import { withinBudget, type ProjectFile } from '../checks/project';
import { decodeResult, maxSource } from './protocol';
import type { LocalOutcome } from './localRun';

export const compiledLanguages = [...toolRuntimes.keys()];
export type Pairing = { remote?: boolean; interactiveTerminal?: boolean; terminalFiles?: boolean; terminalWatch?: boolean; interactiveLanguages?: string[]; interactivePython?: boolean; extensionTools?: boolean; notebookTools?: boolean; workspaceTools?: boolean; latexMeasurements?: boolean; latex?: string[]; key: string; imageId: string; compilers: string[]; servers: string[]; references?: boolean; renameServers?: string[]; projectServers?: string[]; typeServers?: string[]; typePackages?: boolean; importLanguages?: string[]; observationServers?: string[] };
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
    keepalive: 'operation' in message && message.operation === 'close',
    referrerPolicy: 'no-referrer', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    signal: bounded, body });
  if (!response.ok) throw Error('Toolchain unavailable');
  const data = JSON.parse(await (await readBoundedResponseBlob(response,
    'action' in message && message.action === 'latex' ? 9 * 1024 * 1024 : 512 * 1024, bounded)).text());
  if (!data || typeof data !== 'object') throw Error('Invalid tool response');
  return data;
}

export async function connectTools(key: string, signal: AbortSignal, transport: 'local' | 'ssh-tunnel' = 'local'): Promise<Pairing> {
  const { version, imageId, transport: reportedTransport, terminalFiles, terminalWatch, interactiveLanguages = [], interactivePython, interactiveTerminal, extensionTools, notebookTools, workspaceTools, latexMeasurements, latex = [], servers, compilers, references = false, renameServers = [], projectServers = [], typeServers = [], typePackages = false, importLanguages: imports = [], observationServers = [] } = await request(key, { action: 'probe' }, signal);
  const remote = transport === 'ssh-tunnel';
  if (remote ? reportedTransport !== 'ssh-tunnel' || workspaceTools !== true : reportedTransport !== undefined && reportedTransport !== 'local')
    throw Error('Tool transport mismatch');
  const valid = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 64 &&
    value.every(id => typeof id === 'string' && /^[a-z0-9]{1,32}$/.test(id));
  if (!valid(interactiveLanguages) || !interactiveLanguages.every(id => debugModes.includes(id) && id !== 'python') || !valid(latex) || version !== 1 || !validToolImage(imageId) || typeof references !== 'boolean' || typeof typePackages !== 'boolean' || !valid(servers) || !valid(compilers) || !valid(projectServers) ||
      !valid(renameServers) || !renameServers.every(id => servers.includes(id) && renameLanguages.includes(id)) ||
      !projectServers.every(id => servers.includes(id)) || !valid(typeServers) ||
      !typeServers.every(id => projectServers.includes(id)) || !valid(observationServers) ||
      !valid(imports) || !imports.every(id => importLanguages.includes(id)) ||
      !observationServers.every(id => typeServers.includes(id) && packageLanguages.includes(id))) throw Error('Incompatible toolchain');
  // Older images still support the original four languages. Never send a run
  // to an image that did not advertise the active language during pairing.
  return { key, imageId,
    ...(!remote && interactiveLanguages.length && { interactiveLanguages }),
    ...(!remote && interactiveTerminal === true && terminalFiles === true &&
      { terminalFiles, ...(terminalWatch === true && { terminalWatch }) }),
    ...(remote && { remote }), ...(!remote && interactivePython === true && { interactivePython }), ...(!remote && interactiveTerminal === true && { interactiveTerminal }), ...(extensionTools === true && { extensionTools }), ...(notebookTools === true && { notebookTools }), ...(workspaceTools === true && { workspaceTools }), ...(!remote && latexMeasurements === true && { latexMeasurements }), ...(!remote && latex.length && { latex }), servers, references, renameServers, projectServers, typeServers, typePackages, observationServers, importLanguages: imports, compilers: remote ? [] : compiledLanguages.filter(id => compilers.includes(id)) };
}

// All results must belong to the image admitted by the source-free probe.
export async function pairedRequest(pairing: Pairing, message: object, signal: AbortSignal): Promise<Reply> {
  const data = await request(pairing.key, message, signal);
  if (data.imageId === pairing.imageId && validToolImage(data.imageId)) return data;
  // Host failures can be reported without an image, but never carry results.
  if (data.imageId === undefined && (data.status === 'timeout' || data.status === 'unavailable')) return { status: data.status };
  throw Error('Local tool identity changed; restart and pair again');
}

export function sources(files: ProjectFile[]) {
  const seen = new Set<string>();
  if (!withinBudget(files) || !validInputs(files.map(file => file.name))) return;
  for (const { name, source } of files) {
    const path = name.normalize();
    if (!validProjectPath(name) || seen.has(path) || source.includes('\0') || privateLatexSource(name, source) ||
        source.length > maxSource || new TextEncoder().encode(source).length > maxSource) return;
    seen.add(path);
  }
  return files.map(({ name, source }) => ({ name, source }));
}

export async function runTools(tools: Toolchain, language: CodeLanguage, signal: AbortSignal): Promise<LocalOutcome> {
  const files = sources(tools.files);
  if (!files) return { status: 'tooLarge' };
  if (!compiledLanguages.includes(language) || !tools.pairing.compilers.includes(language) || tools.files[0]?.language !== language) return { status: 'unavailable' };
  const response = await pairedRequest(tools.pairing, { action: 'run', language, files }, signal);
  if (response.status === 'timeout') return { status: 'timeout' };
  const result = decodeResult(response);
  if (!result) return { status: 'unavailable' };
  // Record exactly the additional files exposed to the guest, including headers.
  return { status: result.status, output: result.output, imageId: tools.pairing.imageId,
    ...(result.status === 'done' && files.length > 1 && { inputs: files.slice(1).map(file => file.name) }) };
}

async function lsp(tools: Toolchain, action: 'complete' | 'inspect' | 'references', position: number, signal: AbortSignal) {
  const files = sources(tools.files);
  const language = tools.files[0]?.language;
  if (!files || !language || !tools.pairing.servers.includes(language) || !Number.isSafeInteger(position) ||
      position < 0 || position > files[0]!.source.length) throw Error('Invalid request');
  const data = await pairedRequest(tools.pairing, { action, language, files, position }, signal);
  if (action === 'references' && data.status === 'unsupported') return data;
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

export async function inspectTools(tools: Toolchain, position: number, signal: AbortSignal, definitionsOnly = false) {
  const data = await lsp(tools, 'inspect', position, signal);
  const links: { index: number; offset: number; line: number; label: string }[] = [];
  for (const kind of ['definitions', 'diagnostics'] as const) {
    if (definitionsOnly && kind === 'diagnostics') continue;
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

export async function referenceTools(tools: Toolchain, position: number, signal: AbortSignal) {
  if (!tools.pairing.references) return;
  const data = await lsp(tools, 'references', position, signal);
  if (data.status === 'unsupported') return;
  if (!Array.isArray(data.references) || data.references.length > 128 ||
      typeof data.truncated !== 'boolean') throw Error('Invalid LSP references');
  const hits: { index: number; offset: number; end: number; line: number; column: number; preview: string }[] = [];
  const seen = new Set<string>();
  for (const row of data.references) {
    const index = row?.index;
    if (!Number.isSafeInteger(index) || !tools.files[index]) continue;
    const source = tools.files[index]!.source;
    const offset = lspOffset(source, row.position);
    const end = lspOffset(source, row.end);
    if (offset === undefined || end === undefined || offset >= end || end - offset > 512 ||
        row.position.line !== row.end.line || source.slice(offset, end).includes('\r')) continue;
    const id = [index, offset, end].join(':');
    if (seen.has(id)) continue;
    seen.add(id);
    // Display only text from the same immutable buffer that will be opened.
    const preview = source.slice(offset - Math.min(48, row.position.character), offset + 96).split(/\r?\n/, 1)[0]!.trim();
    hits.push({ index, offset, end, line: row.position.line + 1, column: row.position.character + 1, preview });
  }
  hits.sort((a, b) => a.index - b.index || a.offset - b.offset);
  return { hits, truncated: data.truncated };
}

// Local file indices are relative to the explicit selection, whereas the
// existing preview and transaction work in entry-first project order.
export async function renameTools(tools: Toolchain, project: ProjectFile[], position: number,
  next: string, signal: AbortSignal) {
  const language = tools.files[0]?.language;
  if (!language || !tools.pairing.renameServers?.includes(language) || !validRename(language, next)) return null;
  const files = sources(tools.files);
  const indices = tools.files.map(file => project.indexOf(file));
  if (!files || indices[0] !== 0 || indices.includes(-1) || !Number.isSafeInteger(position) ||
      position < 0 || position > files[0]!.source.length) return null;
  const data = await pairedRequest(tools.pairing, { action: 'rename', language, files, position, next }, signal);
  if (signal.aborted || data.status !== 'done' || data.truncated) return null;
  const edits = checkedRename(language, files, position, next, data.edits);
  if (!edits) return null;
  return { edits: edits.map(edit => ({ ...edit, index: indices[edit.index]! })) };
}

export type RuntimeHint = { name: string; types: string[]; after: number; until: number; members: string[] };
export type Observation = { status: 'failed' | 'unsupported' | 'timeout' } | {
  status: 'done'; name: string; line: number; hint?: RuntimeHint; types: { name: string; count: number }[]; truncated: boolean;
};

// Execution is deliberately separate from lsp(), even when completion is enabled.
export async function observeTools(tools: Toolchain, position: number, signal: AbortSignal): Promise<Observation> {
  const language = tools.files[0]?.language;
  const files = sources(tools.files);
  const source = files?.[0]?.source;
  if (!language || !packageLanguages.includes(language) || !tools.pairing.observationServers?.includes(language) ||
      source === undefined || !Number.isSafeInteger(position) || position < 0 || position > source.length ||
      /[\uDC00-\uDFFF]/.test(source.charAt(position))) throw Error('Invalid observation');
  const { status, name, position: start, types, truncated, hints } =
    await pairedRequest(tools.pairing, { action: 'observe', language, files, position, completion: true }, signal);
  if (status === 'unsupported' || status === 'timeout' || status === 'failed') return { status };
  if (status !== 'done' || typeof name !== 'string' || !/^\$?[\p{L}_][\p{L}\p{M}\p{N}_]{0,95}$/u.test(name) ||
      typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0 || !source.startsWith(name, start) ||
      start > position || position > start + name.length || typeof truncated !== 'boolean' ||
      !Array.isArray(types) || types.length > 16) throw Error('Invalid observation');
  let total = 0;
  const seen = new Set<string>();
  const samples = types.map(item => {
    if (typeof item?.name !== 'string' || !/^[\p{L}_][\p{L}\p{M}\p{N}_.\\:{}[\]@` ,?+!-]{0,95}$/u.test(item.name) ||
        seen.has(item.name) || !Number.isSafeInteger(item.count) || item.count < 1 ||
        (total += item.count) > 256) throw Error('Invalid sample');
    seen.add(item.name);
    return { name: String(item.name), count: Number(item.count) };
  });
  // Older guests can still display counts. Only complete from a successful,
  // bounded observation tied to a statement and its enclosing block.
  let hint: RuntimeHint | undefined;
  if (hints !== undefined && !truncated && samples.length) {
    if (!hints || typeof hints !== 'object') throw Error('Invalid hints');
    const { after, until, members } = hints as Reply;
    if (typeof after !== 'number' || typeof until !== 'number' || !Number.isSafeInteger(after) ||
        !Number.isSafeInteger(until) || after < start + name.length || after > until || until > source.length ||
        !Array.isArray(members) || members.length > 48 || !members.every(member => typeof member === 'string' &&
          member.length <= 64 && (language === 'ruby' ? /^[a-zA-Z_]\w*[?!]?$/ : language === 'r'
            ? /^[\p{L}_][\p{L}\p{N}_.]*$/u : /^[\p{L}_][\p{L}\p{M}\p{N}_]*$/u).test(member))) throw Error('Invalid hints');
    hint = { name, types: [...seen], after, until, members: [...new Set<string>(members)] };
  }
  return { status, name, ...(hint && { hint }), line: source.slice(0, start).split('\n').length, types: samples, truncated };
}

export async function observeImports(tools: Toolchain, signal: AbortSignal): Promise<ImportRun> {
  const entry = tools.files[0];
  const files = sources(tools.files);
  if (!entry || !files || !tools.pairing.importLanguages?.includes(entry.language)) return { status: 'unavailable' };
  const { runtimeSites, readImports } = await import('./importSamples');
  const plan = runtimeSites(entry);
  if (!plan.sites.length) return { status: 'unsupported' };
  signal.throwIfAborted();
  const data = await pairedRequest(tools.pairing, { action: 'imports', language: entry.language, files, sites: plan.sites }, signal);
  return readImports(tools.files, plan, data);
}

export type LatexResult = { output: string; pdf?: Blob; locations: [number, number, number][] };

export function readLatexResult(data: Reply, files: ProjectFile[]): LatexResult {
  const { status, pdf, locations, output } = data;
  if (typeof output !== 'string' || output.length > 8192) throw Error('Invalid compiler output');
  if (status === 'failed') return { output, locations: [] };
  const lines = files.map(file => file.source.split('\n').length);
  if (status !== 'done' || typeof pdf !== 'string' || pdf.length > 8 * 1024 * 1024 ||
    !Array.isArray(locations) || locations.length > 10000 || !locations.every(item =>
      Array.isArray(item) && item.length === 3 && item.every(Number.isSafeInteger) &&
      lines[item[0]] && item[1] > 0 && item[1] <= lines[item[0]] + 1 && item[2] > 0 && item[2] <= 10000)) {
    throw Error('Invalid LaTeX result');
  }
  const bytes = atob(pdf);
  if (!bytes.startsWith('%PDF-') || !bytes.slice(-1024).includes('%%EOF')) throw Error('Invalid PDF');
  return { output, locations, pdf: new Blob([Uint8Array.from(bytes, c => c.charCodeAt(0))], { type: 'application/pdf' }) };
}

export function validFigures(figures: File[]) {
  return figures.length <= 32 && new Set(figures.map(f => f.name.normalize())).size === figures.length &&
    figures.every(f => f.name.length <= 200 && /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*\.(?:png|jpe?g|pdf)$/iu.test(f.name) &&
      f.name.toLowerCase() !== 'omi-output.pdf' && f.size > 0) &&
    figures.reduce((total, file) => total + file.size, 0) <= 3 * 1024 * 1024;
}

export async function buildLatex(tools: Toolchain, engine: string, signal: AbortSignal, images: File[] = []) {
  const files = sources(tools.files);
  if (!files || !tools.pairing.latex?.includes(engine) || !['pdflatex', 'xelatex', 'lualatex'].includes(engine) ||
      !/\.tex$/i.test(files[0]!.name)) throw Error('Unavailable LaTeX engine or source');
  if (!validFigures(images)) throw Error('Invalid figures');
  const figures = [];
  for (const file of images) {
    signal.throwIfAborted();
    const bytes = new Uint8Array(await file.arrayBuffer());
    let data = '';
    for (let i = 0; i < bytes.length; i += 24576) data += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
    figures.push({ name: file.name, data });
  }
  signal.throwIfAborted();
  return readLatexResult(await pairedRequest(tools.pairing, { action: 'latex', engine, files, figures }, signal), tools.files);
}

export async function measureLatex(pairing: Pairing, engine: string, project: { name: string; source: string }[],
  assets: { name: string; data: string }[], sites: import('../../../editor/latexObservation').LatexSite[], signal: AbortSignal) {
  if (!pairing.latexMeasurements || !pairing.latex?.includes(engine) || !['pdflatex', 'xelatex', 'lualatex'].includes(engine)) throw Error('engine');
  const { instrumentLatex, readMeasurements } = await import('../../../editor/latexObservation');
  const measure = crypto.randomUUID().replaceAll('-', '');
  const input = (sites.length ? instrumentLatex(project, sites, measure, engine) : project).map(f => ({ ...f, language: 'latex' as const }));
  const files = sources(input);
  const figures = assets.map(({ name, data }) => ({ name, data }));
  if (!files || !/\.tex$/i.test(files[0]!.name) || figures.length > 32 ||
      figures.reduce((n, f) => n + f.data.length, 0) > 4 * 1024 * 1024) throw Error('project');
  signal.throwIfAborted();
  const reply = await pairedRequest(pairing, { action: 'latex', engine, files, figures, measure }, signal);
  const result = readLatexResult(reply, input);
  if (!result.pdf || !sites.length) return { ...result, observations: [] };
  const { renderedSamples } = await import('../../../services/latexRenderedText');
  const samples = await renderedSamples(result.pdf, measure, sites.length, signal);
  return { ...result, observations: readMeasurements(sites, samples) };
}

export type WorkspaceRequest = { action: 'terminal'; command: string; packages: boolean }
  | { action: 'task'; task: string } | { action: 'extension'; extension: string; task: string } | { action: 'notebook' } | { action: 'packages' } | { action: 'debug'; line: number; steps: number };

export async function workspaceTools(tools: Toolchain, job: WorkspaceRequest, signal: AbortSignal) {
  const files = sources(tools.files);
  if (!tools.pairing.workspaceTools || !files || (job.action === 'extension' && !tools.pairing.extensionTools) ||
      (job.action === 'notebook' && (!tools.pairing.notebookTools || !files[0]?.name.endsWith('.ipynb')))) throw Error('Workspace unavailable');
  const reply = await pairedRequest(tools.pairing, { ...job, language: tools.files[0]!.language, files }, signal);
  if (reply.status === 'timeout' || reply.status === 'unavailable') return { status: reply.status, output: '' };
  const result = decodeResult(reply);
  if (!result) throw Error('Invalid workspace result');
  return result;
}

export type ProjectDiagnostic = { index: number; received: boolean; truncated: boolean;
  findings: { offset: number; line: number; message: string }[] };
export async function diagnoseTools(tools: Toolchain, signal: AbortSignal): Promise<ProjectDiagnostic[]> {
  const files = sources(tools.files), language = tools.files[0]?.language;
  if (!tools.pairing.workspaceTools || !files || !language || !tools.pairing.servers.includes(language))
    throw Error('Project analysis unavailable');
  const data = await pairedRequest(tools.pairing, { action: 'diagnose', language, files, position: 0 }, signal);
  if (data.status !== 'done' || !Array.isArray(data.reports) || data.reports.length > files.length)
    throw Error('Project analysis unavailable');
  const seen = new Set<number>();
  let total = 0;
  return data.reports.map(report => {
    const index = report?.index;
    if (!Number.isSafeInteger(index) || !files[index] || seen.has(index) || typeof report.received !== 'boolean' ||
        typeof report.truncated !== 'boolean' || !Array.isArray(report.diagnostics) || report.diagnostics.length > 16 ||
        (total += report.diagnostics.length) > 128 || (!report.received && report.diagnostics.length)) throw Error('Invalid diagnostics');
    seen.add(index);
    const findings = report.diagnostics.map((row: { position: { line: number; character: number }; message: string }) => {
      const offset = lspOffset(files[index]!.source, row?.position);
      if (offset === undefined || typeof row.message !== 'string' || row.message.length > 512) throw Error('Invalid diagnostic');
      return { offset, line: row.position.line + 1, message: row.message };
    });
    return { index, received: report.received, truncated: report.truncated, findings };
  });
}

type TerminalSize = { cols: number; rows: number };

// Keyboard frames never carry source files. Never retry a
// frame after an ambiguous failure: it might already have executed.
export async function openTerminal(tools: Toolchain, size: TerminalSize, signal: AbortSignal) {
  const { pairing } = tools;
  const files = sources(tools.files);
  if (!pairing.interactiveTerminal || pairing.remote || !files?.length) throw Error('Terminal unavailable');
  const base = { action: 'pty', imageId: pairing.imageId };
  const { session, status } = await pairedRequest(pairing, { ...base, operation: 'open', files, ...size }, signal);
  if (status !== 'running' || typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session))
    throw Error('Invalid terminal session');
  let sequence = 0, closed = false;
  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', close);
    void pairedRequest(pairing, { ...base, operation: 'close', session }, AbortSignal.timeout(5000)).catch(() => {});
  }
  signal.addEventListener('abort', close, { once: true });
  if (signal.aborted) close();
  const exchange = async (input: Uint8Array, { cols, rows }: TerminalSize) => {
    if (closed || input.length > 16384) throw Error('Invalid terminal input');
    const frame = sequence++;
    const reply = await pairedRequest(pairing, { ...base, operation: 'sync', session, sequence: frame, cols, rows,
      data: btoa(String.fromCharCode(...input)) }, signal);
    if (reply.session !== session || reply.sequence !== frame || typeof reply.data !== 'string' ||
        reply.data.length > 43692 || (reply.status !== 'running' && reply.status !== 'closed')) throw Error('Invalid terminal frame');
    const output = Uint8Array.from(atob(reply.data), c => c.charCodeAt(0));
    if (output.length > 32768) throw Error('Invalid terminal output');
    if (reply.status === 'closed') {
      closed = true;
      signal.removeEventListener('abort', close);
    }
    return { output, closed };
  };
  const sync = pairing.terminalFiles ? terminalFiles(async job => {
    if (closed) throw Error('Terminal closed');
    const data = await pairedRequest(pairing, { ...base, operation: 'files', session, ...job }, signal);
    if (closed || data.session !== session) throw Error('Terminal changed');
    return data.reply;
  }, files, pairing.terminalWatch) : undefined;
  return Object.assign(exchange, { sync });
}
