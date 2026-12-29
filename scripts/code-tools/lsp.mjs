import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { typePackages } from './project-lsp/packages.mjs';
import { extensions } from './project-lsp/languages.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const maxMessage = 4 * 1024 * 1024;
const scriptIds = new Map([
  ['js', 'javascript'], ['mjs', 'javascript'], ['cjs', 'javascript'], ['jsx', 'javascriptreact'],
  ['ts', 'typescript'], ['mts', 'typescript'], ['cts', 'typescript'], ['tsx', 'typescriptreact'],
]);
const siblingExtensions = {
  python: extensions.python, c: ['c', 'h'], cpp: ['cpp', 'cc', 'cxx', 'c', 'hpp', 'h'],
  shell: ['sh', 'bash'], rust: ['rs'], go: ['go'],
};

// Content-Length counts UTF-8 bytes, not JS characters. Accept fragmented
// headers and coalesced notifications without parsing partial JSON.
export function frames(receive) {
  let buffer = Buffer.alloc(0);
  return chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const split = buffer.indexOf('\r\n\r\n');
      if (split < 0 && buffer.length <= 8192) return;
      if (split < 0 || split > 8192) throw Error('Invalid LSP header');
      const headers = buffer.toString('ascii', 0, split);
      const size = Number(/^Content-Length: *(\d+)\r?$/im.exec(headers)?.[1]);
      if (!Number.isInteger(size) || size <= 0 || size > maxMessage) throw Error('Invalid LSP length');
      const end = split + 4 + size;
      if (buffer.length < end) return;
      const message = JSON.parse(buffer.toString('utf8', split + 4, end));
      buffer = buffer.subarray(end);
      receive(message);
    }
  };
}

function text(value, limit = 512) {
  return typeof value === 'string' ? value.slice(0, limit) : '';
}

export function completionItems(result) {
  const items = Array.isArray(result) ? result : result?.items;
  if (!Array.isArray(items)) return [];
  const labels = new Map();
  for (const item of items) {
    // Only offer plain text. Never accept commands, snippets, additional
    // workspace edits, markup or arbitrary edit ranges from an extension.
    if (typeof item?.label !== 'string' || item.label.length > 128) continue;
    const label = item.label.trim();
    const insert = item.textEdit?.newText ?? item.insertText ?? label;
    if (typeof insert !== 'string' || insert.length > 256) continue;
    if (!label || !insert || /[\p{Cc}]/u.test(label + insert) || item?.insertTextFormat === 2 ||
        item?.additionalTextEdits?.length || insert.endsWith('$0')) continue;
    labels.set(label, { label, insert, detail: text(item.detail, 192) });
    if (labels.size >= 128) break;
  }
  return [...labels.values()];
}

// Accept only plain replacements in selected, opened documents. File
// operations, annotations, commands and edits to external paths fail closed.
export function renameLocations(edit, next, locations, opened) {
  if (!edit || typeof edit !== 'object' || Object.keys(edit).length !== 1) throw RangeError();
  const references = [];
  function add(uri, edits) {
    const index = locations.indexOf(uri);
    if (index < 0 || !opened.includes(uri) || !Array.isArray(edits) || !edits.length) throw RangeError();
    for (const item of edits) {
      if (item?.newText !== next || Object.keys(item).length !== 2 || !item.range?.start || !item.range.end ||
          references.length >= 128) throw RangeError();
      references.push({ index, position: item.range.start, end: item.range.end });
    }
  }
  if (edit.changes && typeof edit.changes === 'object') {
    for (const [uri, rows] of Object.entries(edit.changes)) add(uri, rows);
  } else if (Array.isArray(edit.documentChanges)) {
    for (const row of edit.documentChanges) {
      if (row?.kind || Object.keys(row).length !== 2 || (row.textDocument?.version != null &&
          row.textDocument.version !== 1)) throw RangeError();
      add(row.textDocument?.uri, row.edits);
    }
  }
  if (!references.length) throw RangeError();
  return { status: 'done', references, truncated: false };
}

export async function inspect(command, root, { action, files, language, position, next }) {
  const renaming = action === 'rename';
  const diagnosing = action === 'diagnose';
  const locations = files.map(file => pathToFileURL(join(root, file.name)).href);
  const uri = locations[0];
  const entry = files[0];
  if (!Number.isSafeInteger(position) || position < 0 || position > entry.source.length) throw Error('Invalid cursor');
  const prefix = entry.source.slice(0, position).split('\n');
  const cursor = { line: prefix.length - 1, character: prefix.at(-1).length };
  const rootUri = pathToFileURL(root).href;
  const folders = [{ uri: rootUri, name: 'studio' }];
  if (language === 'rust' && !files.some(f => f.name === 'Cargo.toml')) {
    writeFileSync(join(root, 'Cargo.toml'), '[package]\nname="studio"\nversion="0.1.0"\nedition="2021"\n[[bin]]\nname="studio"\npath=' +
      JSON.stringify(entry.name) + '\n', { flag: 'wx' });
  }
  const project = command === 'project';
  const packages = project && typePackages(language, files);
  if (project && !Object.hasOwn(extensions, language)) throw Error('Invalid project language');
  const args = project ? [process.execPath, fileURLToPath(new URL('./project-lsp/server.mjs', import.meta.url)), language] : command;
  const child = spawn(args[0], args.slice(1), { cwd: root, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map();
  // rust-analyzer starts indexing after initialize. Querying immediately
  // can return an empty result even for a field in the current file.
  const loadingRust = command[0] === 'rust-analyzer';
  const indexed = Promise.withResolvers();
  const pyright = command[1]?.endsWith('/pyright/langserver.index.js') === true;
  const published = Promise.withResolvers();
  let diagnostics = [];
  const allDiagnostics = new Map();
  const normalize = rows => rows.slice(0, 16).map(d => ({ position: d.range?.start, message: text(d.message), severity: d.severity }));
  let serial = 0, failed = false;
  function send(message) {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    child.stdin.write('Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
  }
  function request(method, params) {
    if (failed) return Promise.reject(Error('Language server stopped'));
    const id = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send({ id, method, params });
    });
  }
  function stop() {
    failed = true;
    indexed.resolve();
    for (const job of pending.values()) job.reject(Error('Language server stopped'));
    pending.clear();
    child.kill('SIGKILL');
  }
  const receive = frames(message => {
    if (message.method === 'experimental/serverStatus' && message.params?.quiescent) indexed.resolve();
    if (diagnosing && message.method === 'textDocument/publishDiagnostics' && locations.includes(message.params?.uri) &&
        Array.isArray(message.params.diagnostics)) {
      allDiagnostics.set(message.params.uri, { diagnostics: normalize(message.params.diagnostics), truncated: message.params.diagnostics.length >= 16 });
    }
    if (message.method === 'textDocument/publishDiagnostics' && message.params?.uri === uri &&
        Array.isArray(message.params.diagnostics)) {
      published.resolve();
      diagnostics = message.params.diagnostics.slice(0, 64).map(d => ({
        position: d.range?.start, message: text(d.message), severity: d.severity,
      }));
    }
    if (message.id == null) return;
    if (message.method) {
      if (message.method === 'workspace/configuration') {
        return send({ id: message.id, result: message.params.items.map(() => null) });
      }
      if (message.method === 'workspace/workspaceFolders') return send({ id: message.id, result: folders });
      return send({ id: message.id, error: { code: -32601, message: 'Unsupported client request' } });
    }
    const job = pending.get(message.id);
    pending.delete(message.id);
    if (job && (project || action === 'references' || renaming) && message.error) job.reject(Error('Project indexing failed'));
    else if (job) job.resolve(message.result);
  });
  child.stdout.on('data', chunk => { try { receive(chunk); } catch { stop(); } });
  child.on('error', stop);
  child.on('exit', stop);
  child.stdin.on('error', stop);
  const timer = setTimeout(stop, 38000);
  try {
    const init = await request('initialize', { processId: null, rootUri, workspaceFolders: folders,
      ...(command[0] === 'clangd' && language === 'c' && { initializationOptions: { fallbackFlags: ['-xc'] } }),
      ...(loadingRust && { initializationOptions: { cargo: { buildScripts: { enable: false } }, procMacro: { enable: false } } }),
      capabilities: { ...(loadingRust && { experimental: { serverStatusNotification: true } }),
        general: { positionEncodings: ['utf-16'] }, workspace: { workspaceFolders: true, ...(renaming && { workspaceEdit: { documentChanges: true } }) },
        textDocument: { publishDiagnostics: { relatedInformation: false }, completion: { completionItem: { snippetSupport: false } }, hover: { contentFormat: ['plaintext'] } } } });
    const caps = init?.capabilities;
    if (!caps || (caps.positionEncoding && caps.positionEncoding !== 'utf-16')) throw Error('Unsupported LSP');
    send({ method: 'initialized', params: {} });
    const activeId = ({ jsx: 'javascriptreact', tsx: 'typescriptreact', shell: 'shellscript' })[language] ?? language;
    const opened = [];
    for (const [i, file] of files.entries()) {
      let languageId = activeId;
      if (i) {
        const ext = file.name.split('.').pop().toLowerCase();
        if (project) {
          if (packages.excluded.has(file.name) || !extensions[language].includes(ext)) continue;
        } else if (language === 'latex') {
          if (!['tex', 'cls', 'sty', 'bib'].includes(ext)) continue;
          if (ext === 'bib') languageId = 'bibtex';
        } else if (action !== 'references' && !renaming && !diagnosing) continue;
        else if (command[0] === 'typescript-language-server') {
          if (!scriptIds.has(ext)) continue;
          languageId = scriptIds.get(ext);
        } else if (!siblingExtensions[language]?.includes(ext)) continue;
      }
      opened.push(locations[i]);
      send({ method: 'textDocument/didOpen', params: { textDocument: {
        uri: locations[i], languageId, text: file.source, version: 1,
        ...(project && { library: packages.libraries.get(file.name) }),
      } } });
    }
    if (loadingRust) await Promise.race([indexed.promise, delay(12000, undefined, { ref: false })]);
    const params = { textDocument: { uri }, position: cursor };
    if (diagnosing) {
      if (project) {
        const rows = await request('omi/projectDiagnostics', {});
        if (!Array.isArray(rows)) throw Error('Invalid project diagnostics');
        for (const row of rows) if (opened.includes(row.uri) && Array.isArray(row.diagnostics))
          allDiagnostics.set(row.uri, { diagnostics: normalize(row.diagnostics), truncated: row.truncated === true });
      } else {
        // Push diagnostics are asynchronous. Never turn silence into a clean result.
        await delay(3500);
      }
      let remaining = 128;
      const reports = opened.map(uri => {
        const result = allDiagnostics.get(uri);
        if (!result) return { index: locations.indexOf(uri), received: false, diagnostics: [], truncated: false };
        const diagnostics = result.diagnostics.slice(0, remaining);
        remaining -= diagnostics.length;
        return { index: locations.indexOf(uri), received: true, diagnostics, truncated: result.truncated || diagnostics.length < result.diagnostics.length };
      });
      return { status: 'done', reports };
    }
    if (action === 'references' || renaming) {
      if (renaming ? !caps.renameProvider : !caps.referencesProvider) return { status: 'unsupported' };
      // clangd indexes each open document asynchronously. Wait for the
      // sibling ASTs before querying uses from a header or another unit.
      if (command[0] === 'clangd' && caps.documentSymbolProvider) {
        await Promise.all(opened.slice(1).map(uri => request('textDocument/documentSymbol', { textDocument: { uri } })));
      }
      if (renaming) {
        const edit = await request('textDocument/rename', { ...params, newName: next });
        return renameLocations(edit, next, locations, opened);
      }
      if (pyright) await Promise.race([published.promise, delay(4000, undefined, { ref: false })]);
      // Pyright removes the cursor occurrence when includeDeclaration is
      // false. Ask for the full list and remove the resolved definition.
      const definitions = pyright ? [await request('textDocument/definition', params)].flat() : [];
      const rows = await request('textDocument/references', { ...params, context: { includeDeclaration: pyright } });
      // Only selected buffers may become navigation targets.
      const indices = new Map(locations.map((location, i) => [location, i]));
      const references = [];
      for (const row of Array.isArray(rows) ? rows : []) {
        const index = indices.get(row?.uri);
        if (index === undefined || (project && packages.excluded.has(files[index].name)) || !row.range?.start || !row.range.end) continue;
        if (definitions.some(d => d?.uri === row.uri && d.range?.start?.line === row.range.start.line &&
            d.range.start.character === row.range.start.character)) continue;
        if (references.length === 128) return { status: 'done', references, truncated: true };
        references.push({ index, position: row.range.start, end: row.range.end });
      }
      return { status: 'done', references, truncated: false };
    }
    if (action === 'complete') {
      const result = caps.completionProvider && await request('textDocument/completion', { ...params, context: { triggerKind: 1 } });
      return { status: 'done', items: completionItems(result) };
    }
    const [hover, target] = await Promise.all([
      caps.hoverProvider && request('textDocument/hover', params),
      caps.definitionProvider && request('textDocument/definition', params),
      project ? undefined : pyright ? Promise.race([published.promise, delay(4000, undefined, { ref: false })]) : delay(1200),
    ]);
    // TypeScript can publish its first diagnostics after resolving the symbol.
    if (!project && !pyright && !diagnostics.length) await delay(500);
    const contents = [hover?.contents].flat().map(x => text(x?.value ?? x, 4096)).join('\n').slice(0, 4096);
    const definitions = [target].flat().flatMap(item => {
      const index = locations.indexOf(item?.uri ?? item?.targetUri);
      const start = (item?.range ?? item?.targetSelectionRange)?.start;
      return index < 0 || !start ? [] : [{ index, position: start }];
    }).slice(0, 32);
    if (packages) {
      const warnings = [];
      if (packages.invalid) warnings.push('Invalid type package pins in omi.lock.json');
      if (packages.missing.length) warnings.push('Missing selected type sources: ' + packages.missing.join(', '));
      if (packages.excluded.size && !packages.libraries.size && !warnings.length)
        warnings.push('Select omi.lock.json and matching vendor sources for type analysis');
      for (const message of warnings) diagnostics.push({ position: { line: 0, character: 0 }, message: text(message), severity: 2 });
    }
    return { status: 'done', hover: contents, definitions, diagnostics: diagnostics.slice(0, 64) };
  } finally {
    clearTimeout(timer);
    stop();
  }
}
