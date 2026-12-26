import { latexContext, MacroLimit } from './latexMacros';
import { regions, semanticTex, type TableOptions } from './latexStructures';
import type { Node, Schema } from '@tiptap/pm/model';
import { sha256HexSync } from '../model/stateDigest';
import { decodeLatex, LatexError, projectLatex, type Plan, type Projection } from './latexManuscript';

const limit = 2 * 1024 * 1024;
const digest = (s: string) => sha256HexSync(new TextEncoder().encode(s));
type Range = { from: number; to: number };
type Binding = Range & { id: string; rendered: string; derived?: boolean };
type SourceMap = { version: number; digest: string; links: Binding[] };

// Static interpretation leaves the original source in the hidden block.
// Rewriting a derived value is allowed only if replay reproduces the edit.
function projectPart(ctx: ReturnType<typeof latexContext>, raw: string, schema: Schema) {
  const part = raw.replace(/\r\n?/g, '\n');
  const verbatim = part.startsWith('\\begin{verbatim}');
  const expanded = verbatim ? part : ctx.expand(part);
  const options: TableOptions = { decode: text => decodeLatex(text, schema, 1) };
  const normalized = semanticTex(expanded, options);
  if (!normalized || normalized.length > 512 * 1024) throw Error('unsupported');
  let node = decodeLatex(normalized, schema, 1);
  if (options.metadata) {
    node = node.type.createChecked({ ...node.attrs, omiVisual: { ...node.attrs.omiVisual, ...options.metadata } });
  }
  const block = projectLatex(schema.topNodeType.create(null, [node])).blocks[0]!;
  if (block.locked || !node.attrs.omiBlockId) throw Error('unsupported');
  return { node, body: block.body, derived: !!options.metadata || part !== normalized || part.includes('$') || /^\\begin\{(?:quote|enumerate|itemize)\}/.test(part) };
}

// Match plain literal spans, never command names, environment names, labels
// or source comments. Verify the full regenerated projection before export.
function literals(text: string) {
  const values: Range[] = [];
  let from = 0;
  function flush(until: number) {
    const value = text.slice(from, until);
    if (!value.trim()) return;
    values.push({ from: from + value.length - value.trimStart().length, to: from + value.trimEnd().length });
  }
  for (const token of text.matchAll(/\\(?:begin|end|label)\{[^{}\n]*\}|\\(?:[\p{L}@]+\*?|.)|%[^\r\n]*|[{}[\]\r\n&$]/gu)) {
    flush(token.index);
    from = token.index + token[0].length;
  }
  flush(text.length);
  return values;
}

function rewriteDerived(ctx: ReturnType<typeof latexContext>, raw: string, expected: string, body: string, schema: Schema) {
  const before = projectPart(ctx, ctx.maskComments(raw), schema).body;
  if (digest(before) !== expected || raw.length > 65536) throw new LatexError(0);
  const spans = literals(raw);
  if (spans.length > 2048) throw new LatexError(0);
  const verify = (candidate: string) => {
    try { return projectPart(ctx, ctx.maskComments(candidate), schema).body === body; }
    catch (e) { if (e instanceof MacroLimit) throw e; return false; }
  };
  // Preserve separate arguments, including reordered and repeated parameters.
  const prior = literals(before), after = literals(body);
  if (prior.length === after.length && prior.length <= 2048) {
    const replacements = new Map<string, string>();
    for (const [i, span] of prior.entries()) {
      const old = before.slice(span.from, span.to);
      const value = body.slice(after[i]!.from, after[i]!.to);
      if (old !== value) replacements.set(old, value);
    }
    const parts: string[] = [];
    const seen = new Set<string>();
    let last = 0;
    for (const span of spans) {
      const value = raw.slice(span.from, span.to);
      const replacement = replacements.get(value);
      if (replacement !== undefined) {
        if (seen.has(value)) { last = 0; break; }
        seen.add(value);
        parts.push(raw.slice(last, span.from), replacement);
        last = span.to;
      }
    }
    if (last) {
      const candidate = parts.join('') + raw.slice(last);
      if (verify(candidate)) return candidate;
    }
  }
  // An argument may be surrounded by fixed words supplied by the macro.
  let start = 0, end = 0;
  while (start < before.length && before[start] === body[start]) start++;
  while (end < Math.min(before.length, body.length) - start && before[before.length - 1 - end] === body[body.length - 1 - end]) end++;
  const removed = before.slice(start, before.length - end);
  const inserted = body.slice(start, body.length - end);
  let answer: string | undefined, attempts = 0;
  for (const span of spans) {
    const value = raw.slice(span.from, span.to);
    const index = before.indexOf(value);
    if (index < 0 || index > start || index + value.length < start + removed.length) continue;
    if (++attempts > 16) throw new LatexError(0);
    const pos = span.from + start - index;
    const candidate = raw.slice(0, pos) + inserted + raw.slice(pos + removed.length);
    if (verify(candidate)) {
      if (answer !== undefined) throw new LatexError(0);
      answer = candidate;
    }
  }
  if (!answer) throw new LatexError(0);
  return answer;
}

export function importSource(base: Projection, source: string) {
  if (!source.trim() || source.length > limit || source.includes('\0') || /^% OMI(?:-ARCHIVE|:|-(?:PACKAGE|END))/m.test(source)) throw new LatexError(0);
  const schema = base.doc.type.schema;
  const issues: { line: number; reason: 'limit' | 'unknown' }[] = [];
  let ctx: ReturnType<typeof latexContext>;
  let ranges: ReturnType<typeof regions>;
  try {
    ctx = latexContext(source);
    ranges = regions(ctx);
  } catch (e) {
    ctx = latexContext('');
    ranges = [];
    issues.push({ line: 1, reason: e instanceof MacroLimit ? 'limit' : 'unknown' });
  }
  const links: Binding[] = [];
  const nodes: Node[] = [];
  for (const { from, to, line } of ranges) {
    ctx.advance(from);
    try {
      const text = ctx.visible.slice(from, to);
      const original = source.slice(from, to);
      const part = original.startsWith('\\begin{verbatim}') ? original : text;
      const { node, body, derived } = projectPart(ctx, part, schema);
      nodes.push(node);
      links.push({ from, to, id: node.attrs.omiBlockId, rendered: digest(body),
        ...(derived || original !== text ? { derived: true } : {}) });
    } catch (e) {
      issues.push({ line, reason: e instanceof MacroLimit ? 'limit' : 'unknown' });
    }
  }
  if (nodes.length + base.blocks.length + 1 > 10000) throw new LatexError(0);
  const map: SourceMap = { version: 1, digest: digest(source), links };
  const id = crypto.randomUUID();
  if (JSON.stringify(map).length > limit) throw new LatexError(0);
  const archive = schema.nodes.codeBlock!.createChecked({ omiBlockId: id, omiBlockType: 'paragraph',
    omiAnchorId: id, language: 'latex', omiSourceName: 'source-' + id + '.tex',
    omiHideFromPublication: true, omiLatexMap: JSON.stringify(map) }, schema.text(source));
  if (!archive.attrs.omiLatexMap || archive.attrs.omiHideFromPublication !== true) throw new LatexError(0);
  nodes.push(archive);
  // Applying an import must leave the entire linked view within its
  // projection budget, including the protected source and expansion escapes.
  projectLatex(schema.topNodeType.create(null, [...base.doc.content.content, ...nodes]));
  const plan: Plan = { changes: [{ pos: base.doc.content.size, nodes }], visual: nodes.some(n => n.type.name === 'omiVisualBlock') };
  return { plan, protectedCount: issues.length, issues, stats: ctx.stats(), nodes: nodes.slice(0, -1) };
}

// Detect deleted, reordered, split or newly inserted nodes and edits to the
// original source independently. Never guess which ranges an edit belongs to.
export function updateSource(base: Projection, index: number) {
  const archive = base.blocks[index]?.node;
  if (!archive || archive.type.name !== 'codeBlock' || archive.attrs.language !== 'latex' ||
    typeof archive.attrs.omiLatexMap !== 'string' || archive.attrs.omiLatexMap.length > limit ||
    archive.textContent.length > limit) throw new LatexError(0);
  const map: SourceMap = JSON.parse(archive.attrs.omiLatexMap);
  const source = archive.textContent;
  if (map.version !== 1 || !Array.isArray(map.links) || map.links.length > index ||
      map.digest !== digest(source)) throw new LatexError(0);
  const ctx = map.links.some(link => link?.derived) ? latexContext(source) : undefined;
  const defaultBreak = source.match(/\r\n?|\n/)?.[0] ?? '\n';
  const result: string[] = [];
  let cursor = 0;
  for (const [i, link] of map.links.entries()) {
    const block = base.blocks[index - map.links.length + i]!;
    if (typeof link.id !== 'string' || !link.id || block.node.attrs.omiBlockId !== link.id ||
        block.locked || block.kept.size || !Number.isInteger(link.from) || !Number.isInteger(link.to) ||
        link.from < cursor || link.to <= link.from || link.to > source.length) throw new LatexError(i + 1);
    const old = source.slice(link.from, link.to);
    const linebreak = old.match(/\r\n?|\n/)?.[0] ?? defaultBreak;
    let updated = old;
    if (digest(block.body) !== link.rendered) {
      if (link.derived && ctx) {
        ctx.advance(link.from);
        updated = rewriteDerived(ctx, old, link.rendered, block.body, base.doc.type.schema);
      } else updated = block.body.replace(/\n/g, linebreak);
    }
    result.push(source.slice(cursor, link.from), updated);
    cursor = link.to;
  }
  result.push(source.slice(cursor));
  return result.join('');
}
