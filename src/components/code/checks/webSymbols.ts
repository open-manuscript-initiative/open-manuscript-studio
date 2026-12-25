import type { SyntaxNode } from '@lezer/common';
import { parser as css } from '@lezer/css';
import { parser as html } from '@lezer/html';
import { fileIndex, localPath, relativePath } from '../../../model/codeFiles';
import { hitLimit, type Location, type SearchReport } from '../../../model/projectSearch';
import { fits, scripts, withinBudget, type ProjectFile } from './project';
import type { SymbolRequest, WebOptions } from './symbols';

type Kind = 'class' | 'id' | 'variable' | 'css' | 'script' | 'html';
type Site = Location & { kind: Kind; name: string; definition: boolean; group?: string[] };
const identifier = /^[\p{L}\p{M}\p{N}_-]{1,128}$/u;
const idRefs = new Set(['for', 'list', 'form', 'headers', 'aria-controls', 'aria-labelledby', 'aria-describedby',
  'aria-owns', 'aria-details', 'aria-errormessage', 'aria-activedescendant']);
const isPath = (kind: Kind) => kind === 'css' || kind === 'html' || kind === 'script';

function scan(file: ProjectFile, index: number, cursor: number, record: (site: Site) => void) {
  const { source } = file;
  const inside = (from: number, to: number) => cursor >= from && cursor <= to;
  function add(kind: Kind, from: number, to: number, definition = false, group?: string[]) {
    const name = source.slice(from, to);
    if (isPath(kind) ? name.length > 255 || !/^[\p{L}\p{N}_. /-]*$/u.test(name) || name.startsWith('/') :
      name && !identifier.test(name)) return;
    if (name || inside(from, to)) record({ index, from, to, kind, name, definition, group });
  }

  function path(kind: Kind, from: number, to: number) {
    const text = source.slice(from, to);
    const plain = text.split(/[?#]/, 1)[0]!;
    if (plain || !text) add(kind, from, from + plain.length);
  }

  function stylesheet(start: number, end: number, inline = false) {
    // Parse style attributes as declarations. All ranges stay in the
    // original document, including when a selector follows non-BMP text.
    const text = (inline ? 'x{' : '') + source.slice(start, end) + (inline ? '}' : '');
    const offset = start - (inline ? 2 : 0);
    const tree = css.parse(text);
    tree.iterate({ enter(ref) {
      const from = offset + ref.from, to = offset + ref.to;
      if (ref.name === 'ClassName') add('class', from, to, true);
      if (ref.name === 'IdName') add('id', from + 1, to);
      if (ref.name === 'VariableName' && ref.node.parent?.name === 'Declaration') add('variable', from, to, true);
      if (ref.name === 'CallExpression') {
        const node = ref.node, callee = node.getChild('Callee'), args = node.getChild('ArgList');
        if (callee && args && text.slice(callee.from, callee.to).toLowerCase() === 'var') {
          const value = text.slice(args.from + 1, args.to);
          const match = /^\s*([\p{L}\p{N}\p{M}_-]*)/u.exec(value)!;
          const pos = offset + args.from + 1 + match[0].length;
          add('variable', pos - match[1]!.length, pos);
        }
      }
      if (ref.name === 'ImportStatement' && !inline) {
        const call = ref.node.getChild('CallLiteral');
        const literal = ref.node.getChild('StringLiteral') ?? call?.getChild('StringLiteral') ??
          call?.getChild('ParenthesizedContent');
        if (literal) {
          const quote = literal.name === 'StringLiteral' ? 1 : 0;
          path('css', offset + literal.from + quote, offset + literal.to - quote);
        } else if (inside(from, to)) {
          // A half-typed quoted URL has no literal node yet.
          const prefix = source.slice(from, cursor);
          const partial = /^@import\s*(?:url\(\s*['"]?|['"])([\p{L}\p{N}_. /-]*)$/iu.exec(prefix);
          if (partial) path('css', cursor - partial[1]!.length, cursor);
        }
      }
    } });
    // The parser emits an error node for a selector with just a sigil.
    if (!inline && inside(start + 1, end) && /[.#]/.test(source[cursor - 1]!)) {
      let node: SyntaxNode | null = tree.resolveInner(cursor - offset, -1);
      while (node && !['StyleSheet', 'RuleSet'].includes(node.name)) {
        if (['Declaration', 'StringLiteral', 'Comment', 'CallLiteral', 'ImportStatement'].includes(node.name)) return;
        node = node.parent;
      }
      const cls = source[cursor - 1] === '.';
      add(cls ? 'class' : 'id', cursor, cursor, cls);
    }
  }

  if (file.language === 'css') return stylesheet(0, source.length);
  html.parse(source).iterate({ enter(ref) {
    if (ref.name === 'StyleText') stylesheet(ref.from, ref.to);
    if (ref.name !== 'OpenTag' && ref.name !== 'SelfClosingTag') return;
    const tag = ref.node.getChild('TagName');
    if (!tag) return;
    const element = source.slice(tag.from, tag.to).toLowerCase();
    const attrs = new Map<string, { from: number; to: number; value: string }>();
    for (const attr of ref.node.getChildren('Attribute')) {
      const key = attr.getChild('AttributeName');
      const value = attr.getChild('AttributeValue') ?? attr.getChild('UnquotedAttributeValue');
      if (!key || !value) continue;
      const quote = value.name === 'AttributeValue' ? source[value.from] : undefined;
      const from = value.from + (quote ? 1 : 0);
      const to = value.to - (quote && value.to > from && source[value.to - 1] === quote ? 1 : 0);
      attrs.set(source.slice(key.from, key.to).toLowerCase(), { from, to, value: source.slice(from, to) });
    }
    for (const [key, { from, to, value }] of attrs) {
      if (key === 'style') stylesheet(from, to, true);
      else if (key === 'id') add('id', from, to, true);
      else if (key === 'class' || idRefs.has(key)) {
        const kind = key === 'class' ? 'class' : 'id';
        const words = value.split(/\s+/);
        for (const token of value.matchAll(/\S+/g)) {
          add(kind, from + token.index, from + token.index + token[0].length, false, words);
        }
        if (inside(from, to) && (cursor === from || /\s/.test(source[cursor - 1]!)) &&
            (cursor === to || /\s/.test(source[cursor]!))) add(kind, cursor, cursor, false, words);
      } else if (element === 'script' && key === 'src') path('script', from, to);
      else if (element === 'link' && key === 'href' && attrs.get('rel')?.value.toLowerCase().split(/\s+/).includes('stylesheet')) {
        path('css', from, to);
      } else if (element === 'a' && key === 'href') {
        if (value.startsWith('#')) add('id', from + 1, to);
        else path('html', from, to);
      }
    }
  } });
}

// A page sees its own styles and the transitive closure of its stylesheet
// links. A sheet sees pages that actually use it, never unrelated pages
// reached through another shared stylesheet.
export function webSymbols({ files, position, mode }: SymbolRequest): SearchReport | WebOptions | undefined {
  if (!withinBudget(files) || !Number.isInteger(position) || position < 0 ||
      position > files[0]!.source.length || !fits(files[0]!.source)) return;
  const noSymbol = mode === 'definition' || mode === 'references' ? { hits: [], truncated: false } : undefined;
  const index = fileIndex(files);
  const sites: Site[] = [];
  const imports = files.map(() => new Set<number>());
  let active: Site | undefined;
  function target(site: Site) {
    const key = relativePath(files[site.index]!.name, site.name);
    const matches = key ? index.lookup(key) : [];
    if (matches.length !== 1) return;
    const language = files[matches[0]!]!.language;
    if (site.kind === 'script' ? scripts.includes(language) : language === site.kind) return matches[0];
  }
  for (const [i, file] of files.entries()) {
    if (!['css', 'html'].includes(file.language) || !fits(file.source) ||
        (i && index.lookup(file.name).length !== 1)) continue;
    scan(file, i, i ? -1 : position, site => {
      if (sites.length >= 24000) return;
      sites.push(site);
      if (!i && position <= site.to && (!active || site.name)) {
        const sigil = site.kind === 'class' && site.definition ? '.' : site.kind === 'id' && !site.definition ? '#' : '';
        if (site.from <= position || (site.from === position + 1 && file.source[position] === sigil)) active = site;
      }
      if (site.kind === 'css') {
        const j = target(site);
        if (j !== undefined) imports[i]!.add(j);
      }
    });
    if (sites.length >= 24000) return;
    if (!i && !active) return noSymbol;
  }
  if (!active) return;
  const current: Site = active;
  const visible = new Set([0]);
  if (files[0]!.language === 'css') {
    const parents = files.map(() => new Set<number>());
    imports.forEach((edges, i) => edges.forEach(j => parents[j]!.add(i)));
    for (const i of visible) for (const j of parents[i]!) visible.add(j);
  }
  const ancestors = new Set(visible);
  for (const i of visible) for (const j of imports[i]!) visible.add(j);
  const path = isPath(current.kind);
  const matches = sites.filter(s => visible.has(s.index) && s.kind === current.kind && s !== current && s.name);
  if (mode === 'complete') {
    if (position < current.from) return;
    const options = new Map<string, number>();
    const prefix = current.name.slice(0, position - current.from);
    function offer(label: string, i: number) {
      if (label.length <= 255 && label.startsWith(prefix) && label !== current.name &&
          !options.has(label) && options.size < hitLimit) options.set(label, i);
    }
    if (path) {
      files.forEach((file, i) => {
        if (ancestors.has(i) || index.lookup(file.name).length !== 1 || (current.kind === 'script' ?
          !scripts.includes(file.language) : file.language !== current.kind)) return;
        const spec = localPath(files[0]!.name, file.name);
        if (spec) offer((prefix.startsWith('./') && !spec.startsWith('../') ? './' : '') + spec, i);
      });
    } else {
      const used = new Set(current.group);
      if (current.kind === 'id' && current.definition) {
        for (const site of matches) if (site.definition) used.add(site.name);
      }
      for (const site of matches) {
        if (site.definition !== current.definition && !used.has(site.name)) offer(site.name, site.index);
      }
    }
    return { from: current.from, to: current.to, options: [...options].map(([label, index]) => ({ label, index })) };
  }
  if (!current.name || (mode !== 'definition' && mode !== 'references')) return noSymbol;
  const destination = path ? target(current) : undefined;
  const hits: Location[] = [];
  if (path && mode === 'definition' && destination !== undefined) hits.push({ index: destination, from: 0, to: 0 });
  else if (!path || (mode === 'references' && destination !== undefined)) {
    for (const s of path ? sites : [current, ...matches]) {
      if (path ? s.kind !== current.kind || target(s) !== destination :
          s.name !== current.name || s.definition !== (mode === 'definition')) continue;
      if (hits.length === hitLimit) return { hits, truncated: true };
      hits.push({ index: s.index, from: s.from, to: s.to });
    }
  }
  return { hits, truncated: false };
}
