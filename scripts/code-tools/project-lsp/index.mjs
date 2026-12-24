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
  if (!Object.hasOwn(extensions, language)) throw Error('Unsupported grammar');
  await Parser.init();
  const parser = new Parser();
  const wasm = import.meta.resolve('@lumis-sh/wasm-' + language + '/tree-sitter-' + language + '.wasm');
  parser.setLanguage(await Language.load(fileURLToPath(wasm)));
  return parser;
}

export async function createIndex(language) {
  const parser = await createParser(language);
  const symbols = [], libraries = new Map();
  const analysis = language === 'sql' ? sqlAnalysis(symbols, libraries) : semantics(language, symbols, libraries);
  let types;
  let active;
  let remaining = 500000;

  function open({ uri, text, library }) {
    if (library) libraries.set(uri, library);
    const tree = parser.parse(text);
    if (!tree) throw Error('Parse cancelled');
    const diagnostics = [];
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
      if (!active) {
        const lines = text.split('\n');
        const starts = [0];
        for (const line of lines) starts.push(starts.at(-1) + line.length + 1);
        active = { uri, tree, lines, starts, diagnostics };
      }
      else tree.delete();
    }
  }

  function lookup({ textDocument, position }, partial) {
    if (!active || active.uri !== textDocument.uri) return [];
    const { line, character } = position;
    const source = active.lines[line];
    if (source === undefined || character < 0 || character > source.length) return [];
    const token = active.tree.rootNode.descendantForPosition({ row: line, column: Math.max(0, character - 1) });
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
    const offset = active.starts[line] + character;
    let matches = symbols.filter(s => (partial ? s.key.startsWith(key) : s.key === key) &&
      (!s.local || (s.uri === active.uri && offset >= s.local.start && offset < s.local.end)));
    if (analysis) {
      types ??= analysis.resolve();
      matches = types.select(matches, owner, active.uri, offset, partial, key, analysis.receiverAt?.(token, key));
      if (!partial && matches.some(s => s.kind === 'function')) {
        const call = analysis.callAt?.(token, key);
        if (call) matches = types.atCall(matches, call, active.uri);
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

  function detail(s) {
    const lib = libraries.get(s.uri);
    const origin = lib ? lib.id + '@' + lib.version + ' · ' : '';
    return origin + (types?.detail(s) ?? s.header);
  }
  return {
    open,
    diagnostics() {
      if (!active) return [];
      types ??= analysis?.resolve();
      const semantic = types?.diagnostics?.(active.uri) ?? [];
      return [...active.diagnostics, ...semantic.map(d => ({ severity: 2, source: 'OMI', ...d }))].slice(0, 64);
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
