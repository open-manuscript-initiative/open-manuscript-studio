import { assembleLatex, type LatexFile, validateLatexFiles } from './latexFiles';
import { latexContext, MacroLimit } from './latexMacros';
import { regions, semanticTex, type TableOptions } from './latexStructures';
import type { Node, Schema } from '@tiptap/pm/model';
import { sha256HexSync } from '../model/stateDigest';
import { decodeLatex, LatexError, projectLatex, type Plan, type Projection } from './latexManuscript';

const limit = 2 * 1024 * 1024;
const digest = (s: string) => sha256HexSync(new TextEncoder().encode(s));
type Range = { from: number; to: number };
type Binding = Range & { id: string; rendered: string; derived?: boolean };
type SourceMap = { version: 1; digest: string; links: Binding[] };
type ProjectMap = { version: 2; main: string; files: { id: string; name: string; digest: string }[];
  digest: string; links: Binding[] };
type Issue = { line: number; reason: 'limit' | 'unknown'; name?: string };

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
  return interpret(base, source);
}

type Project = ReturnType<typeof assembleLatex> & { files: LatexFile[]; main: string };
export function importLatexProject(base: Projection, files: LatexFile[], main: string) {
  const project = { files, main, ...assembleLatex(files, main) };
  const result = interpret(base, project.source, project);
  const names = [...new Set([...project.paths.names, ...result.stats.names])].slice(0, 40);
  const stats = { ...result.stats, calls: result.stats.calls + project.paths.calls, names };
  return { ...result, stats, dependencies: project.issues, used: project.used };
}

function interpret(base: Projection, source: string, project?: Project) {
  const schema = base.doc.type.schema;
  const issues: Issue[] = [];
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
    const origin = project?.origin(from, to);
    try {
      if (project && !origin) throw Error('cross-file region');
      const text = ctx.visible.slice(from, to);
      const original = source.slice(from, to);
      const part = original.startsWith('\\begin{verbatim}') ? original : text;
      const { node, body, derived } = projectPart(ctx, part, schema);
      nodes.push(node);
      links.push({ from, to, id: node.attrs.omiBlockId, rendered: digest(body),
        ...(derived || original !== text ? { derived: true } : {}) });
    } catch (e) {
      issues.push({ line: origin?.line ?? line, ...(origin && { name: origin.name }), reason: e instanceof MacroLimit ? 'limit' : 'unknown' });
    }
  }
  const files = project?.files ?? [{ name: '', source }];
  if (nodes.length + base.blocks.length + files.length > 10000) throw new LatexError(0);
  const refs = files.map(f => ({ name: f.name, id: crypto.randomUUID(), digest: digest(f.source) }));
  const common = { digest: digest(source), links };
  const map: SourceMap | ProjectMap = project ? { ...common, version: 2, main: project.main, files: refs } : { ...common, version: 1 };
  const metadata = JSON.stringify(map);
  if (metadata.length > limit) throw new LatexError(0);
  const archives = files.map(({ name, source: original }, i) => {
    const id = refs[i]!.id;
    const last = i === files.length - 1;
    const archive = schema.nodes.codeBlock!.createChecked({ omiBlockId: id, omiBlockType: 'paragraph',
      omiAnchorId: id, language: 'latex', omiSourceName: name || 'source-' + id + '.tex',
      omiHideFromPublication: true, omiLatexMap: last ? metadata : null }, original ? schema.text(original) : undefined);
    if ((last && !archive.attrs.omiLatexMap) || archive.attrs.omiHideFromPublication !== true) throw new LatexError(0);
    return archive;
  });
  const appended = [...nodes, ...archives];
  projectLatex(schema.topNodeType.create(null, [...base.doc.content.content, ...appended]));
  const plan: Plan = { changes: [{ pos: base.doc.content.size, nodes: appended }], visual: nodes.some(n => n.type.name === 'omiVisualBlock') };
  return { plan, protectedCount: issues.length, issues, stats: ctx.stats(), nodes };
}

function sourceMap(base: Projection, index: number): SourceMap | ProjectMap {
  const archive = base.blocks[index]?.node;
  if (!archive || archive.type.name !== 'codeBlock' || archive.attrs.language !== 'latex' ||
    typeof archive.attrs.omiLatexMap !== 'string' || archive.attrs.omiLatexMap.length > limit ||
    archive.textContent.length > limit) throw new LatexError(0);
  const map = JSON.parse(archive.attrs.omiLatexMap);
  if (![1, 2].includes(map?.version) || !Array.isArray(map.links) || map.links.length > 10000) throw new LatexError(0);
  return map;
}

export function projectMain(base: Projection, index: number) {
  try {
    const map = sourceMap(base, index);
    if (map.version === 2 && typeof map.main === 'string') return map.main;
  } catch { /* The stored single-source text can still be recovered. */ }
}

// Detect deleted, reordered, split or newly inserted nodes and edits to the
// original source independently. Never guess which ranges an edit belongs to.
function sourceChanges(base: Projection, index: number, map: SourceMap | ProjectMap, source: string) {
  if (map.links.length > index || map.digest !== digest(source)) throw new LatexError(0);
  const ctx = map.links.some(link => link?.derived) ? latexContext(source) : undefined;
  const defaultBreak = source.match(/\r\n?|\n/)?.[0] ?? '\n';
  const result: { from: number; to: number; updated: string }[] = [];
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
    result.push({ from: link.from, to: link.to, updated });
    cursor = link.to;
  }
  return result;
}

function patch(source: string, edits: ReturnType<typeof sourceChanges>) {
  const parts: string[] = [];
  let cursor = 0;
  for (const { from, to, updated } of edits) {
    if (from < cursor) throw new LatexError(0);
    parts.push(source.slice(cursor, from), updated);
    cursor = to;
  }
  parts.push(source.slice(cursor));
  return parts.join('');
}

export function updateSource(base: Projection, index: number) {
  const map = sourceMap(base, index);
  if (map.version !== 1) throw new LatexError(0);
  const source = base.blocks[index]!.node.textContent;
  return patch(source, sourceChanges(base, index, map, source));
}

export function exportLatexProject(base: Projection, index: number, original: boolean) {
  const map = sourceMap(base, index);
  if (map.version !== 2 || !Array.isArray(map.files) || !map.files.length || map.files.length > 128) throw new LatexError(0);
  const first = index + 1 - map.files.length;
  const files = map.files.map(({ id, name, digest: expected }, i) => {
    const node = base.blocks[first + i]?.node;
    if (!node || node.type.name !== 'codeBlock' || node.attrs.omiBlockId !== id ||
        node.attrs.omiSourceName !== name || node.attrs.language !== 'latex' || node.attrs.omiHideFromPublication !== true ||
        node.textContent.length > limit || digest(node.textContent) !== expected) throw new LatexError(0);
    return { name, source: node.textContent };
  });
  validateLatexFiles(files);
  if (original) return files;
  const project = assembleLatex(files, map.main);
  const changes = sourceChanges(base, first, map, project.source);
  const perFile = new Map<string, Map<number, typeof changes[number]>>();
  for (const { from, to, updated } of changes) {
    const origin = project.origin(from, to);
    if (!origin) throw new LatexError(0);
    const entries = perFile.get(origin.name) ?? new Map<number, typeof changes[number]>();
    const prior = entries.get(origin.from);
    // Compare unchanged occurrences too. Editing just one occurrence of
    // a repeated input must never rewrite all the others by accident.
    if (prior && (prior.to !== origin.to || prior.updated !== updated)) throw new LatexError(0);
    entries.set(origin.from, { from: origin.from, to: origin.to, updated });
    perFile.set(origin.name, entries);
  }
  const output = files.map(({ name, source }) => {
    const edits = perFile.get(name);
    return { name, source: edits ? patch(source, [...edits.values()].sort((a, b) => a.from - b.from)) : source };
  });
  // Re-run the complete dependency graph as well as local argument checks.
  // A new declaration, changed include boundary or lost block is a conflict.
  if (output.some((f, i) => f.source !== files[i]!.source)) {
    const empty = projectLatex(base.doc.type.create());
    const replay = importLatexProject(empty, output, map.main);
    if (replay.nodes.length !== changes.length || replay.nodes.some((node, i) =>
      projectLatex(base.doc.type.create(null, [node])).blocks[0]!.body !== base.blocks[first - changes.length + i]!.body)) {
      throw new LatexError(0);
    }
  }
  return output;
}
