import { fileURLToPath } from 'node:url';
import { Language, Parser } from 'web-tree-sitter';
import { sqlAnalysis } from './sql.mjs';
import { semantics } from './semantic.mjs';
import { declaration, extensions, fold, wordPattern } from './languages.mjs';

const point = p => ({ line: p.row, character: p.column });
const range = node => ({ start: point(node.startPosition), end: point(node.endPosition) });
const ignored = /(?:comment|string|heredoc|^text$)/;
const allowed = /^[\p{ID_Continue}$@.?!-]+$/u;

export async function createParser(language) {
  if (!Object.hasOwn(extensions, language) && !['c', 'cpp', 'rust', 'go', 'javascript', 'typescript', 'tsx', 'bash'].includes(language)) throw Error('Unsupported grammar');
  await Parser.init();
  const parser = new Parser();
  const wasm = import.meta.resolve('@lumis-sh/wasm-' + language + '/tree-sitter-' + language + '.wasm');
  parser.setLanguage(await Language.load(fileURLToPath(wasm)));
  return parser;
}

export async function createIndex(language) {
  const parser = await createParser(language);
  const symbols = [], libraries = new Map(), sources = new Map(), findings = new Map();
  const analysis = language === 'sql' ? sqlAnalysis(symbols, libraries) : semantics(language, symbols, libraries);
  let types;
  let active;
  let remaining = 500000, syntaxError = false;

  function open({ uri, text, library }) {
    sources.set(uri, text);
    if (library) libraries.set(uri, library);
    const tree = parser.parse(text);
    if (!tree) throw Error('Parse cancelled');
    syntaxError ||= tree.rootNode.hasError;
    const diagnostics = [];
    findings.set(uri, diagnostics);
    const scope = [];
    const cursor = tree.walk();
    // Walk iteratively. Never retain syntax trees for the sibling files.
    try {
      for (;;) {
        const node = cursor.currentNode;
        if (--remaining < 0 || symbols.length >= 16384) throw Error('Project index limit reached');
        while (scope.length && scope.at(-1).end <= node.startIndex) scope.pop();
        if ((node.isError || node.isMissing) && diagnostics.length < 64) {
          diagnostics.push({ range: range(node), severity: 1, source: 'Tree-sitter',
            message: node.isMissing ? 'Missing ' + node.type : 'Unexpected syntax in ' + (node.parent?.type ?? language) });
        }
        if (!ignored.test(node.type)) {
          const parent = scope.at(-1);
          if (node.isNamed) analysis?.visit(node, parent?.fn, uri, parent?.owner);
          const decl = node.isNamed && declaration(language, node);
          if (decl && allowed.test(decl.name.text)) {
            const name = decl.name.text;
            const key = fold(language, name);
            const local = parent?.local;
            const owner = decl.owner ?? parent?.owner;
            const end = Math.max(decl.name.endIndex, decl.end ?? 0);
            const header = text.slice(node.startIndex, Math.min(end, node.startIndex + 180)).replace(/\s+/gu, ' ').trim();
            const record = { name, key, owner, local, uri, range: range(decl.name), header,
              at: decl.name.startIndex, start: node.startIndex, end: node.endIndex, kind: decl.kind };
            analysis?.capture(record, node);
            if (record.parameter && parent?.fn?.params?.length < 24) parent.fn.params.push(record);
            symbols.push(record);
            if (decl.kind !== 'variable') {
              const start = node.startIndex;
              scope.push({ end: node.endIndex, fn: decl.kind === 'function' ? record : undefined, owner: decl.kind === 'type' ? key : owner,
                local: decl.kind === 'function' ? { start, end: node.endIndex } : local });
            }
          }
          if (cursor.gotoFirstChild()) continue;
        }
        while (!cursor.gotoNextSibling()) {
          if (!cursor.gotoParent()) return diagnostics;
        }
      }
    } finally {
      cursor.delete();
      if (!active) active = { ...buffer(uri, tree), diagnostics };
      else tree.delete();
    }
  }

  function buffer(uri, tree) {
    const lines = sources.get(uri).split('\n');
    const starts = [0];
    for (const line of lines) starts.push(starts.at(-1) + line.length + 1);
    return { uri, tree, lines, starts };
  }

  function lookup({ textDocument, position }, partial, doc = active, candidates = symbols) {
    if (!doc || doc.uri !== textDocument.uri) return [];
    const { line, character } = position;
    const source = doc.lines[line];
    if (source === undefined || character < 0 || character > source.length) return [];
    const token = doc.tree.rootNode.descendantForPosition({ row: line, column: Math.max(0, character - 1) });
    for (let node = token; node; node = node.parent) if (ignored.test(node.type)) return [];
    const word = wordPattern(language);
    let from = character, to = character;
    while (from && word.test(source[from - 1])) from--;
    if (!partial) while (to < source.length && word.test(source[to])) to++;
    const key = fold(language, source.slice(from, to));
    if (!partial && !key) return [];
    const qualifier = /(\$?[\p{ID_Continue}]+)(?:\.|::|->|\?->|\$|:)$/u.exec(source.slice(Math.max(0, from - 140), from))?.[1];
    const module = ['php', 'powershell'].includes(language) &&
      /([\p{ID_Continue}]+)\\$/u.exec(source.slice(Math.max(0, from - 140), from))?.[1];
    const owner = module ? fold(language, module) : qualifier && fold(language, qualifier);
    const offset = doc.starts[line] + character;
    let matches = candidates.filter(s => (partial ? s.key.startsWith(key) : s.key === key) &&
      (!s.local || (s.uri === doc.uri && offset >= s.local.start && offset < s.local.end)));
    if (analysis) {
      types ??= analysis.resolve();
      matches = types.select(matches, owner, doc.uri, offset, partial, key, analysis.receiverAt?.(token, key, doc.uri));
      if (!partial && matches.some(s => s.kind === 'function')) {
        const call = analysis.callAt?.(token, key);
        if (call) matches = types.atCall(matches, call, doc.uri);
      }
    }
    if (!analysis && owner && symbols.some(s => s.owner === owner)) return matches.filter(s => s.owner === owner && !s.local);
    const locals = matches.filter(s => s.local);
    if (!partial && locals.length) {
      const inner = Math.max(...locals.map(s => s.local.start));
      return locals.filter(s => s.local.start === inner);
    }
    return matches.sort((a, b) => Number(!!b.local) - Number(!!a.local));
  }

  // Spelling only narrows the search. Accept a use when the ordinary
  // definition lookup in its own file resolves uniquely to the same location.
  function references(params, strict = false) {
    if (strict && syntaxError) return [];
    const { line, character } = params.position;
    const offset = active.starts[line] + character;
    const declared = symbols.filter(s => s.uri === active.uri && s.at <= offset && offset <= s.at + s.name.length);
    const targets = declared.length ? declared : lookup(params, false);
    const target = targets[0];
    if (targets.length !== 1 || !target.uri || !target.range) return [];
    const same = s => s.uri === target.uri && s.range?.start.line === target.range.start.line &&
      s.range.start.character === target.range.start.character;
    const canonical = symbols.find(same) ?? target;
    if (strict && canonical.kind === 'variable' && symbols.some(s => s !== canonical &&
        s.key === canonical.key && s.uri === canonical.uri && s.owner === canonical.owner &&
        s.local?.start === canonical.local?.start)) return [];
    const word = wordPattern(language), hits = [];
    let budget = 4096;
    if (params.context?.includeDeclaration) hits.push({ uri: target.uri, range: target.range });
    for (const [uri, text] of sources) {
      const keys = new Set([canonical.key]);
      for (const [alias, item] of analysis?.imports?.get(uri) ?? []) {
        if (item.name && fold(language, item.name) === canonical.key) keys.add(alias);
      }
      const candidates = symbols.filter(s => keys.has(s.key));
      const declarations = new Set(candidates.filter(s => s.uri === uri).map(s => s.at));
      let doc = uri === active.uri ? active : undefined;
      try {
        for (let at = 0; at < text.length;) {
          if (!word.test(text[at])) { at++; continue; }
          const start = at++;
          while (at < text.length && word.test(text[at])) at++;
          if (at - start > 128 || !keys.has(fold(language, text.slice(start, at)))) continue;
          if (declarations.has(start)) continue;
          if (--budget < 0) throw Error('Reference search limit reached');
          doc ??= buffer(uri, parser.parse(text));
          const token = doc.tree.rootNode.descendantForIndex(start, start + 1);
          const row = token.startPosition.row;
          const position = { line: row, character: start - doc.starts[row] };
          if (same({ uri, range: { start: position } })) continue;
          const end = { line: row, character: at - doc.starts[row] };
          const matches = lookup({ textDocument: { uri }, position: end }, false, doc, candidates);
          if (strict && matches.length > 1 && matches.some(same)) return [];
          if (matches.length !== 1 || !same(matches[0])) continue;
          hits.push({ uri, range: { start: position, end } });
          if (hits.length >= 129) return hits;
        }
      } finally { if (doc && doc !== active) doc.tree.delete(); }
    }
    return hits;
  }

  function detail(s) {
    const lib = libraries.get(s.uri);
    const origin = lib ? lib.id + '@' + lib.version + ' · ' : '';
    return origin + (types?.detail(s) ?? s.header);
  }
  return {
    open,
    references,
    rename(params) {
      const hits = references({ ...params, context: { includeDeclaration: true } }, true);
      if (!hits.length || hits.length > 128 || hits.some(hit => libraries.has(hit.uri))) return null;
      const changes = Object.create(null);
      for (const { uri, range } of hits) (changes[uri] ??= []).push({ range, newText: params.newName });
      return { changes };
    },
    diagnostics(uri = active?.uri) {
      if (!findings.has(uri)) return [];
      types ??= analysis?.resolve();
      const semantic = types?.diagnostics?.(uri) ?? [];
      return [...findings.get(uri), ...semantic.map(d => ({ severity: 2, source: 'OMI', ...d }))].slice(0, 64);
    },
    complete(params) {
      const items = new Map();
      for (const s of lookup(params, true)) {
        const { name } = s;
        if (!items.has(name)) items.set(name, { label: name, insertText: name, detail: detail(s) });
        if (items.size === 128) break;
      }
      return [...items.values()];
    },
    definitions: params => lookup(params, false).filter(s => s.uri && s.range).slice(0, 32).map(({ uri, range }) => ({ uri, range })),
    hover(params) {
      const value = lookup(params, false).filter((s, i) => !s.variants || !i).slice(0, 8).map(detail).join('\n');
      return value ? { contents: { kind: 'plaintext', value } } : null;
    },
  };
}
