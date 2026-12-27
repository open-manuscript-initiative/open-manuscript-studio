import { latexSlices, listing, literalStart, type PreservedTex } from './latexPreservation';
import { keyChanges } from './latexKeys';
import { scanLabels, bindLabels, destination, labelledBody, insertTargetLabel } from './latexLabels';
import { bibliographyChanges, projectBibliography, updateBibliography } from './latexBibliography';
import { linkNoteCitations } from '../model/latexNoteBibliography';
import { readLatexMap, readLatexAttachments } from '../model/latexAuthoringProfile';
import { notePairs, restorePairs } from './latexNotePairs';
import { newNoteBatch } from './latexFootnotes';
import { decodeDataUrl } from '../model/assets';
import { escapeLatexText } from '../services/latexEscaping';
import { pdfImage, pdfOption, changePdfReference, type PdfRequest, type PdfInfo, type PdfPage,
  changeCaption, changedImage, checkAssets, figure, findAsset, graphicDirs, latexAsset, pictureType, type LatexAsset } from './latexAssets';
import { measuredText, readMeasurements, type Measured } from './latexObservation';
import { assembleLatex, type LatexFile, validateLatexFiles } from './latexFiles';
import { latexContext, MacroLimit } from './latexMacros';
import { regions, semanticTex, type TableOptions } from './latexStructures';
import { closeHistory } from '@tiptap/pm/history';
import type { EditorState } from '@tiptap/pm/state';
import type { Node, Schema } from '@tiptap/pm/model';
import { sha256HexSync } from '../model/stateDigest';
import { visualWriter } from '../services/latexVisualLinks';
import { decodeLatex, visualReader, LatexError, projectLatex, type Plan, type Projection } from './latexManuscript';

const limit = 2 * 1024 * 1024;
const digest = (s: string) => sha256HexSync(new TextEncoder().encode(s));
type Range = { from: number; to: number };
type Binding = Range & { id: string; rendered: string; derived?: boolean; measured?: boolean; image?: string; pdf?: PdfInfo & { digest: string; initial: number } };
type OriginalFiles = { importedFiles?: (LatexFile & { digest: string })[] };
export type SourceMap = OriginalFiles & { version: 1; digest: string; links: Binding[] };
export type ProjectMap = OriginalFiles & { version: 2; main: string; assets?: string; observations?: Measured[]; files: { id: string; name: string; digest: string }[];
  digest: string; links: Binding[] };
type Issue = { line: number; reason: 'limit' | 'unknown'; name?: string };

// Interpretation leaves the original source in the private archive.
// Rewriting a derived value is allowed only if replay reproduces the edit.
function projectPart(ctx: ReturnType<typeof latexContext>, raw: string, schema: Schema, project?: Project, dirs: string[] = [], batch = newNoteBatch(), prepared?: string) {
  const part = raw.replace(/\r\n?/g, '\n');
  const verbatim = listing(part);
  const expanded = prepared ?? (verbatim?.normalized ?? ctx.expand(part));
  if (project?.assets?.length && !verbatim && /\\(?:includegraphics|includesvg)\b/.test(expanded)) {
    const image = graphic(expanded, project, dirs, schema, batch);
    if (image) return image;
  }
  const options: TableOptions = { decode: text => decodeLatex(text, schema, 1) };
  const normalized = semanticTex(expanded, options);
  if (!normalized || normalized.length > 512 * 1024) throw Error('unsupported');
  const start = batch.notes.length;
  let node = decodeLatex(normalized, schema, 1, undefined, batch);
  if (options.metadata) {
    node = node.type.createChecked({ ...node.attrs, omiVisual: { ...node.attrs.omiVisual, ...options.metadata } });
  }
  const block = projectLatex(schema.topNodeType.create(null, [node]), batch.notes.slice(start), batch.bibliography, {}, batch.links).blocks[0]!;
  if (block.locked || !node.attrs.omiBlockId || (block.kept.size && block.external === undefined)) throw Error('unsupported');
  return { node, body: block.external ?? block.body, compiled: block.compiled, image: undefined, pdf: undefined, derived: !!options.metadata || (block.external !== undefined && part !== block.external) ||
    part !== normalized || part.includes('$') || /^\\begin\{(?:quote|enumerate|itemize)\}/.test(part) };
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

function rewriteDerived(ctx: ReturnType<typeof latexContext>, raw: string, expected: string, body: string, schema: Schema, compiled?: string, bibliography?: Projection['bibliography'], links?: Projection['links']) {
  const decode = (text: string) => projectPart(ctx, text, schema, undefined, [], newNoteBatch(bibliography, links));
  const priorBlock = decode(ctx.maskComments(raw));
  const before = priorBlock.body;
  if (digest(before) !== expected || raw.length > 65536) throw new LatexError(0);
  // The exact generated form can be regenerated as a unit. Otherwise keep
  // the existing conservative literal edits for macros and comments.
  if (compiled && priorBlock.compiled === raw && raw.includes('\\footnotemark[') &&
      decode(compiled).body === body) return compiled;
  const spans = literals(raw);
  if (spans.length > 2048) throw new LatexError(0);
  const verify = (candidate: string) => {
    try { return decode(ctx.maskComments(candidate)).body === body; }
    catch (e) { if (e instanceof MacroLimit) throw e; return false; }
  };
  // The same old target may occur several times, with only one retargeted.
  // Match whole commands in occurrence order, including grouped arguments.
  const calls = (text: string) => [...text.matchAll(/\\(?:ref|eqref|autoref|nameref|[cC]ref)[ \t]*\{[a-zA-Z0-9:._/,\- \t]{1,2048}\}/g)];
  const originalCalls = calls(ctx.maskComments(raw)), beforeCalls = calls(before), afterCalls = calls(body);
  if (beforeCalls.length && beforeCalls.length === afterCalls.length && originalCalls.length === beforeCalls.length) {
    let candidate = '', at = 0;
    for (const [i, match] of originalCalls.entries()) {
      if (beforeCalls[i]![0] === afterCalls[i]![0]) continue;
      candidate += raw.slice(at, match.index) + afterCalls[i]![0];
      at = match.index + match[0].length;
    }
    if (at && verify(candidate + raw.slice(at))) return candidate + raw.slice(at);
  }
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
  // Delimiters, line breaks and \par may have changed together. Only
  // regenerate literal notes when the raw text itself decodes identically
  // without macro expansion, comment masking or label removal.
  if (!answer && raw.includes('\\footnote') && body.includes('\\footnote')) {
    const batch = newNoteBatch(bibliography, links);
    const node = decodeLatex(raw.trim().replace(/\r\n?/g, '\n'), schema, 1, undefined, batch);
    const plain = projectLatex(schema.topNodeType.create(null, [node]), batch.notes, batch.bibliography, {}, batch.links).blocks[0]!;
    if (plain.external === before) {
      const candidate = raw.slice(0, raw.length - raw.trimStart().length) +
        body.replace(/\n/g, raw.match(/\r\n?|\n/)?.[0] ?? '\n') + raw.slice(raw.trimEnd().length);
      if (verify(candidate)) return candidate;
    }
  }
  if (!answer) throw new LatexError(0);
  return answer;
}

export function importSource(base: Projection, source: string) {
  if (!source.trim() || source.length > limit || source.includes('\0') || /^% OMI(?:-ARCHIVE|:|-(?:PACKAGE|END))/m.test(source)) throw new LatexError(0);
  return interpret(base, source);
}

export type ProjectExtras = { sourceIds?: ReadonlyMap<string, string>; pdfPages?: PdfPage[]; assets?: LatexAsset[]; observations?: Measured[] };
type Project = ReturnType<typeof sourceGraph> & ProjectExtras & { pdfRequests: PdfRequest[]; files: LatexFile[]; main: string };

function graphic(text: string, project: Project, dirs: string[], schema: Schema, batch: ReturnType<typeof newNoteBatch>) {
  const match = figure(text);
  if (!match) return;
  const asset = findAsset(project.main, match.spec, project.assets ?? [], dirs);
  if (!asset) throw Error('unavailable image');
  let preview: ReturnType<typeof pdfImage> | undefined;
  if (/\.pdf$/i.test(asset.name)) {
    const { page } = pdfOption(match);
    const ready = project.pdfPages?.find(p => p.name === asset.name && p.page === page);
    if (!ready) {
      if (project.pdfRequests.length < 32 && !project.pdfRequests.some(p => p.name === asset.name && p.page === page)) {
        project.pdfRequests.push({ name: asset.name, page });
      }
      throw Error('pdf');
    }
    preview = pdfImage(ready);
  }
  const mediaType = preview?.mediaType ?? pictureType(asset);
  if (!mediaType) throw Error('unavailable image');
  const id = crypto.randomUUID();
  const reader = visualReader(id, 1, batch);
  const caption = reader.read(match.caption?.raw ?? '', 'caption');
  const fileName = asset.name.split('/').pop()!;
  const node = schema.nodes.omiVisualBlock!.createChecked({ omiBlockId: id, omiAnchorId: id, omiBlockType: 'image',
    omiVisual: { kind: 'image', fileName: preview?.fileName ?? fileName, mediaType, alt: fileName, caption, ...reader.metadata(),
      src: preview?.src ?? 'data:' + mediaType + ';base64,' + asset.data } });
  const pdf = preview && { ...preview.pdf, initial: preview.pdf.page };
  return { node, body: canonical(node, batch.links), compiled: undefined, derived: true, image: asset.name, pdf };
}

function canonical(node: Node, links?: Projection['links']) {
  // Keep the existing binding fingerprint for SVG, independent of the
  // temporary filename used in the live LaTeX view.
  if (node.attrs.omiVisual?.mediaType === 'image/svg+xml') {
    node = node.type.createChecked({ ...node.attrs, omiVisual: { ...node.attrs.omiVisual, mediaType: 'image/png' } });
  }
  return projectLatex(node.type.schema.topNodeType.create(null, [node]), [], undefined, {}, links).blocks[0]!.body;
}
// Project admission (paths, reserved markers, encoding, file sizes) remains
// strict. Exhausting the analysis budget after admission is recoverable.
// Do not retain a partial dependency graph or create links into it.
function sourceGraph(files: LatexFile[], main: string): ReturnType<typeof assembleLatex> & { limited?: boolean } {
  try { return assembleLatex(files, main); }
  catch (e) {
    if (!(e instanceof MacroLimit)) throw e;
    return {
      limited: true, source: '', origin: () => undefined, used: [main], bibliographies: new Set(),
      issues: [{ name: main, line: 1, target: main, reason: 'limit' }], paths: latexContext('').stats(),
    };
  }
}

export function importLatexProject(base: Projection, files: LatexFile[], main: string, extras: ProjectExtras = {}) {
  checkAssets(files, extras.assets ?? []);
  const project = { files, main, ...extras, pdfRequests: [] as PdfRequest[], ...sourceGraph(files, main) };
  const result = interpret(base, project.source, project);
  const names = [...new Set([...project.paths.names, ...result.stats.names])].slice(0, 40);
  const stats = { ...result.stats, calls: result.stats.calls + project.paths.calls, names };
  return { ...result, stats, pdfRequests: project.pdfRequests, dependencies: project.issues, used: project.used };
}

function interpret(base: Projection, source: string, project?: Project, exclude?: Set<number>): {
  plan: Plan; nodes: Node[]; preserved: PreservedTex[]; rendered: string[]; protectedCount: number; issues: Issue[];
  stats: ReturnType<ReturnType<typeof latexContext>['stats']>;
  labelsReview: { linked: number; targets: string[]; skipped: string[] };
  references?: { total: number; added: number; blocked: string[]; resources: string[] };
  resolvedTargets?: Set<string>;
} {
  const schema = base.doc.type.schema;
  const issues: Issue[] = [];
  const preserved: PreservedTex[] = [];
  let ctx: ReturnType<typeof latexContext>;
  let ranges: ReturnType<typeof regions>;
  let labels: ReturnType<typeof scanLabels>;
  try {
    if (project?.limited) throw new MacroLimit();
    ctx = latexContext(source);
    ranges = regions(ctx);
    labels = scanLabels(ctx, ranges, exclude);
  } catch (e) {
    ctx = latexContext('');
    ranges = [];
    labels = scanLabels(ctx, ranges);
    const reason = e instanceof MacroLimit ? 'limit' : 'unknown';
    issues.push({ line: 1, reason });
    for (const file of project?.files ?? [{ name: undefined, source }]) {
      preserved.push({ before: 0, name: file.name, line: 1, from: 0, to: file.source.length, raw: file.source, reason });
    }
  }
  const paired = notePairs(source, ranges, ctx.visible, ctx.opaque);
  const dirs = project?.assets?.length ? graphicDirs(ctx.visible.slice(0, ctx.from)) : [];
  let imageBudget = 32 * 1024 * 1024;
  const links: Binding[] = [];
  const nodes: Node[] = [];
  const files = project?.files ?? [{ name: '', source }];
  const sourceIds = project?.sourceIds;
  // Converting an existing project keeps its stable file identities. Only
  // consume the exact code blocks in the captured document, once and in the
  // same undo transaction as the semantic insertion.
  const converted: Plan['changes'] = [];
  if (sourceIds) {
    const ids = new Set(sourceIds.values());
    if (ids.size !== files.length || sourceIds.size !== files.length ||
        files.some(file => !sourceIds.get(file.name))) throw new LatexError(0);
    for (const { node, pos } of base.blocks) {
      if (!ids.has(node.attrs.omiBlockId)) continue;
      if (node.type.name !== 'codeBlock' || node.attrs.omiLatexMap || node.attrs.omiLatexAssets ||
          !['latex', 'text'].includes(node.attrs.language)) throw new LatexError(0);
      converted.push({ pos, original: node, nodes: [] });
      ids.delete(node.attrs.omiBlockId);
    }
    if (ids.size) throw new LatexError(0);
  }
  const refs = files.map(f => ({ name: f.name, id: sourceIds?.get(f.name) ?? crypto.randomUUID(), digest: digest(f.source) }));
  const library = project?.bibliographies.size ? projectBibliography(files, project.bibliographies, refs, base.bibliography) : undefined;
  const batch = newNoteBatch(library?.bibliography ?? base.bibliography, labels.index);
  const positions = new Map<number, Node>();
  const { notes } = batch;
  for (const { from, to, line } of ranges) {
    const noteStart = notes.length, groupStart = batch.groups.length, crossStart = batch.crossReferences.length;
    const { automatic, count } = batch;
    ctx.advance(from);
    const origin = project?.origin(from, to);
    try {
      if (project && !origin) throw Error('cross-file region');
      if (labels.separate.has(from)) continue;
      const pair = paired.get(from);
      if (pair && !pair.raw.trim()) continue;
      const text = pair ? ctx.maskComments(pair.raw) : ctx.visible.slice(from, to);
      const original = pair?.raw ?? source.slice(from, to);
      if (project && /^\\(?:bibliography(?:style)?\s*\{[^{}\\]+\}|addbibresource\s*(?:\[[^\]]*\]\s*)?\{[^{}\\]+\}|printbibliography(?:\[[^\]]*\])?)$/.test(text)) continue;
      const part = literalStart.test(original) ? original : text;
      const samples = new Map<number, { call: string; escaped: string }>();
      const measured = origin && project?.observations?.length ? measuredText(part, origin, project.observations, samples) : undefined;
      const decoded = literalStart.test(part) ? projectPart(ctx, part, schema, project, dirs, batch)
        : ctx.run(part, expanded => expanded ? projectPart(ctx, measured ?? part, schema, project, dirs, batch,
          expanded.replace(/\r\n?/g, '\n')) : undefined, samples);
      if (!decoded) continue;
      const { node, body, image, pdf, derived } = decoded;
      if (image && (imageBudget -= node.attrs.omiVisual.src.length) < 0) throw new MacroLimit();
      nodes.push(node);
      positions.set(from, node);
      links.push({ from, to, id: node.attrs.omiBlockId, rendered: digest(body),
        ...(image && { image }), ...(pdf && { pdf }), ...(measured !== undefined && { measured: true }),
        ...(derived || original !== text ? { derived: true } : {}) });
    } catch (e) {
      // A failure later in the paragraph must not create orphan notes.
      notes.length = noteStart;
      for (const ref of batch.crossReferences.splice(crossStart)) batch.links.occurrences.delete(ref.id);
      for (const group of batch.groups.splice(groupStart)) {
        for (const citation of group.citations) batch.bibliography?.occurrences.delete(citation.id);
      }
      batch.automatic = automatic;
      batch.count = count;
      const issue: Issue = { line: origin?.line ?? line, ...(origin && { name: origin.name }), reason: e instanceof MacroLimit ? 'limit' : 'unknown' };
      issues.push(issue);
      preserved.push({ ...issue, before: nodes.length, from: origin?.from ?? from, to: origin?.to ?? to, raw: source.slice(from, to) });
    }
  }
  if (nodes.length + base.blocks.length + files.length > 10000) throw new LatexError(0);
  const { namedAnchors, resolved, failed } = bindLabels(labels, positions, base.crossData);
  const { crossReferences } = batch;
  // A forward target may itself be unsupported (for example a missing
  // image). Retry once, protecting the dependent paragraphs as a unit.
  if (crossReferences.some(ref => !resolved.has(ref.targetId))) {
    if (exclude) throw new LatexError(0);
    if (project) project.pdfRequests.length = 0;
    return interpret(base, source, project, failed);
  }
  for (const ref of crossReferences) ref.targetId = resolved.get(ref.targetId)!;
  const payload = project?.assets?.length ? JSON.stringify({ original: project.assets }) : undefined;
  const common = { digest: digest(source), links, ...(payload && { assets: digest(JSON.stringify(project!.assets)) }),
    ...(project?.observations?.length && { observations: project.observations }) };
  const map: SourceMap | ProjectMap = project ? { ...common, version: 2, main: project.main, files: refs } : { ...common, version: 1 };
  const metadata = JSON.stringify(map);
  if (metadata.length > limit) throw new LatexError(0);
  const archives = files.map(({ name, source: original }, i) => {
    const id = refs[i]!.id;
    const last = i === files.length - 1;
    const archive = schema.nodes.codeBlock!.createChecked({ omiBlockId: id, omiBlockType: 'paragraph',
      omiAnchorId: id, language: 'latex', omiSourceName: name || 'source-' + id + '.tex',
      omiLatexRecords: last && library?.records.length ? library.records.map(record => record.id) : null,
      omiHideFromPublication: true, omiLatexMap: last ? metadata : null, omiLatexAssets: last ? payload ?? null : null }, original ? schema.text(original) : undefined);
    if ((last && payload && archive.attrs.omiLatexAssets !== payload) || (last && !archive.attrs.omiLatexMap) || archive.attrs.omiHideFromPublication !== true) throw new LatexError(0);
    return archive;
  });
  const appended = [...nodes, ...archives];
  linkNoteCitations(notes, batch.bibliography);
  const removed = new Set(converted.map(change => change.pos));
  const retained = converted.length ? base.blocks.filter(block => !removed.has(block.pos)).map(block => block.node) : base.doc.content.content;
  projectLatex(schema.topNodeType.create(null, [...retained, ...appended]), [...base.notes.values(), ...notes], batch.bibliography, { crossReferences: [...(base.crossData.crossReferences ?? []), ...crossReferences],
    namedAnchors: [...(base.crossData.namedAnchors ?? []), ...namedAnchors] });
  const plan: Plan = { notes, changes: [...converted, { pos: base.doc.content.size, nodes: appended }], visual: nodes.some(n => n.type.name === 'omiVisualBlock') };
  if (namedAnchors.length || crossReferences.length) plan.links = { namedAnchors, crossReferences };
  const labelsReview = { linked: crossReferences.length, targets: namedAnchors.map(a => a.source!.originalName!), skipped: [...new Set([...labels.skipped, ...labels.index.unresolved])] };
  if (library?.records.length || batch.groups.length) plan.references = { records: library?.records ?? [], groups: batch.groups };
  const references = library && { total: library.total, blocked: library.blocked, resources: library.resources, added: library.records.length };
  const resolvedTargets = library && new Set(library.bibliography.targets.values());
  return { plan, labelsReview, references, resolvedTargets, preserved, protectedCount: issues.length, issues, stats: ctx.stats(), nodes, rendered: links.map(link => link.rendered) };
}

export function sourceMap(base: Projection, index: number): SourceMap | ProjectMap {
  const archive = base.blocks[index]?.node;
  if (!archive || archive.type.name !== 'codeBlock' || archive.attrs.language !== 'latex' ||
    typeof archive.attrs.omiLatexMap !== 'string' || archive.attrs.omiLatexMap.length > limit ||
    archive.textContent.length > limit) throw new LatexError(0);
  const map = readLatexMap(archive.attrs.omiLatexMap);
  if (!map || (map.version !== 1 && map.version !== 2)) throw new LatexError(0);
  return map as SourceMap | ProjectMap;
}

// A synchronized working source can differ from the first import. Keep
// that first, immutable version inside the already private, bounded map.
export function originalFiles(base: Projection, index: number, map = sourceMap(base, index)): LatexFile[] {
  const files = map.version === 2 ? map.files : [{ id: base.blocks[index]!.node.attrs.omiBlockId, name: 'main.tex', digest: map.digest }];
  const imported = map.importedFiles;
  if (imported !== undefined && (!Array.isArray(imported) || imported.length !== files.length)) throw new LatexError(0);
  const output = files.map(({ id, name, digest: expected }, i) => {
    const node = base.blocks[index + 1 - files.length + i]?.node;
    if (!node || node.attrs.omiBlockId !== id || node.type.name !== 'codeBlock' ||
        node.attrs.omiHideFromPublication !== true || (map.version === 2 && node.attrs.omiSourceName !== name) ||
        digest(node.textContent) !== expected) throw new LatexError(0);
    if (!imported) return { name, source: node.textContent };
    const prior = imported[i];
    if (prior?.name !== name || typeof prior.source !== 'string' || digest(prior.source) !== prior.digest) throw new LatexError(0);
    return { name, source: prior.source };
  });
  validateLatexFiles(output);
  return output;
}

export function projectMain(base: Projection, index: number) {
  try {
    const map = sourceMap(base, index);
    if (map.version === 2 && typeof map.main === 'string') return map.main;
  } catch { /* The stored single-source text can still be recovered. */ }
}

type ObservationShift = Map<number, number>;
type Origin = NonNullable<ReturnType<ReturnType<typeof assembleLatex>['origin']>>;

// Treat each measured result as an immutable token while matching edits to
// literal source spans. A repeated value or a changed number is ambiguous.
function rewriteMeasured(ctx: ReturnType<typeof latexContext>, raw: string, origin: Origin, samples: Measured[],
  expected: string, body: string, schema: Schema) {
  const local = samples.filter(s => s.name === origin.name && s.from >= origin.from && s.from < origin.to);
  if (!local.length || local.length > 64 || raw.length > 65536 || body.length > 65536) throw new LatexError(0);
  const once = (text: string, token: string) => {
    const at = text.indexOf(token);
    if (!token || at < 0 || text.indexOf(token, at + 1) !== -1) throw new LatexError(0);
    return at;
  };
  const rendered = measuredText(ctx.maskComments(raw), origin, local)!;
  const before = projectPart(ctx, rendered, schema).body;
  if (digest(before) !== expected) throw new LatexError(0);
  const prefix = 'OMI' + crypto.randomUUID().replaceAll('-', '');
  const placeholders = local.map((s, i) => ({ ...s, value: prefix + i + 'X' }));
  const protect = (text: string) => {
    let pos = 0, marked = '';
    for (const [i, sample] of local.entries()) {
      const token = escapeLatexText(sample.value);
      const at = once(text, token);
      const end = at + token.length;
      if ((/\d$/.test(token) && /^[.,]\d/.test(text.slice(end, end + 2))) ||
          (/^\d/.test(token) && /(?:\d[.,]|[+−-])$/.test(text.slice(Math.max(0, at - 2), at)))) throw new LatexError(0);
      const word = /[\p{L}\p{N}\p{M}]/u;
      if (at < pos || (word.test(token[0]!) && word.test(text[at - 1] ?? '')) ||
          (word.test(token.at(-1)!) && word.test(text[end] ?? ''))) throw new LatexError(0);
      marked += text.slice(pos, at) + placeholders[i]!.value;
      pos = end;
    }
    return marked + text.slice(pos);
  };
  const marked = measuredText(raw, origin, placeholders)!;
  const candidate = rewriteDerived(ctx, marked, digest(protect(before)), protect(body), schema);
  // Preserve every command, comment, group boundary and token position
  // relative to the surrounding syntax, including the formatting of a call.
  const structure = (text: string) => text.match(/\\(?:[\p{L}@]+\*?|.)|%[^\r\n]*|[{}[\]&#$^~_]|OMI[a-f0-9]{32}\d+X/gu) ?? [];
  if (JSON.stringify(structure(marked)) !== JSON.stringify(structure(candidate))) throw new LatexError(0);
  let pos = 0, updated = '';
  const shifts: ObservationShift = new Map();
  for (const [i, placeholder] of placeholders.entries()) {
    const sample = local[i]!;
    const at = once(candidate, placeholder.value);
    const end = at + placeholder.value.length;
    if (at < pos || (/^\\[\p{L}@]+$/u.test(sample.call) && /[\p{L}@]/u.test(candidate[end] ?? ''))) throw new LatexError(0);
    updated += candidate.slice(pos, at);
    shifts.set(sample.from, origin.from + updated.length - sample.from);
    updated += sample.call;
    pos = end;
  }
  return { updated: updated + candidate.slice(pos), shifts };
}

// Detect deleted, reordered, split or newly inserted nodes and edits to the
// original source independently. Never guess which ranges an edit belongs to.
function sourceChanges(base: Projection, index: number, map: SourceMap | ProjectMap, source: string,
  pdfNames = new Map<string, string>(), locate?: ReturnType<typeof assembleLatex>['origin']) {
  if (map.links.length > index || map.digest !== digest(source)) throw new LatexError(0);
  if (!map.links.length) return [];
  const split = source.includes('\\footnotemark') && source.includes('\\footnotetext');
  const checkLinks = base.links.occurrences.size > 0;
  const ctx = split || checkLinks || map.links.some(link => link?.derived || link?.measured) ? latexContext(source) : undefined;
  const additions = new Map<number, { kind: string; key: string }>();
  let writeLinks = base.links;
  if (checkLinks && ctx) {
    // Match the exact destination in this archive, including label-only
    // lines, even when a different project uses the same TeX name.
    const labels = scanLabels(ctx, regions(ctx));
    writeLinks = labels.index;
    const local = new Map<string, { key?: string; index: number; kind: string }>();
    for (const [i, link] of map.links.entries()) {
      const node = base.blocks[index - map.links.length + i]!.node;
      const target = destination(node);
      const key = labels.index.keys.get(String(link.from));
      if (target) local.set(target.id, { key, index: i, kind: target.kind });
    }
    const positions = new Map(map.links.map((link, i) => [link.id, i]));
    for (const ref of base.links.occurrences.values()) {
      const i = positions.get(ref.sourceBlockId);
      if (i === undefined) continue;
      const target = local.get(ref.targetId);
      const key = base.links.originals.get(ref.targetId) ?? base.links.keys.get(ref.targetId);
      if (!target || !key || (target.key && target.key !== key)) throw new LatexError(i + 1);
      if (!target.key) {
        if (!/^omi-(?:section|equation|figure|table)-[0-9]+$/.test(key) ||
            labels.skipped.has(key) || labels.index.targets.has(key)) throw new LatexError(i + 1);
        additions.set(target.index, { kind: target.kind, key });
      }
    }
  }
  const ranges = ctx ? regions(ctx) : [];
  const paired: ReturnType<typeof notePairs> = split && ctx ? notePairs(source, ranges, ctx.visible, ctx.opaque) : new Map();
  // Replay state changes once in source order, including setup-only ranges
  // with no manuscript node. Probes of a changed range are transactional.
  const bindings = new Map(map.links.map(link => [link.from, link]));
  let next = 0;
  function advance(position: number) {
    if (!ctx) return;
    while (next < ranges.length && ranges[next]!.from < position) {
      const { from, to } = ranges[next++]!;
      ctx.advance(from);
      const link = bindings.get(from);
      const pair = paired.get(from);
      const raw = pair ? ctx.maskComments(pair.raw) : ctx.visible.slice(from, to);
      if (!raw.includes('\\') || literalStart.test(raw)) continue;
      const origin = locate?.(from, to);
      if (locate && !origin) continue;
      const samples = new Map<number, { call: string; escaped: string }>();
      if (origin && map.version === 2 && map.observations?.length) measuredText(raw, origin, map.observations, samples);
      try {
        ctx.run(raw, expanded => {
          if (expanded && !link) throw Error('unconverted');
        }, samples);
      } catch (e) {
        if (e instanceof MacroLimit && link) throw new LatexError(0);
      }
    }
    ctx.advance(position);
  }
  const defaultBreak = source.match(/\r\n?|\n/)?.[0] ?? '\n';
  const result: { from: number; to: number; updated: string; shifts?: ObservationShift }[] = [];
  let cursor = 0;
  for (const [i, link] of map.links.entries()) {
    const block = base.blocks[index - map.links.length + i]!;
    if (typeof link.id !== 'string' || !link.id || block.node.attrs.omiBlockId !== link.id ||
        block.locked || (block.kept.size && block.external === undefined) || !Number.isInteger(link.from) || !Number.isInteger(link.to) ||
        link.from < cursor || link.to <= link.from || link.to > source.length) throw new LatexError(i + 1);
    const old = paired.get(link.from)?.raw ?? source.slice(link.from, link.to);
    const linebreak = old.match(/\r\n?|\n/)?.[0] ?? defaultBreak;
    let updated = old, shifts: ObservationShift | undefined;
    const body = block.external ?? block.body;
    if (digest(link.image ? canonical(block.node, base.links) : body) !== link.rendered) {
      if (literalStart.test(old)) {
        const original = listing(old);
        const next = listing(body);
        if (!original || !next || digest(original.normalized) !== link.rendered) throw new LatexError(i + 1);
        try { updated = original.update(next.code); }
        catch { throw new LatexError(i + 1); }
      } else if (link.measured) {
        const origin = locate?.(link.from, link.to);
        if (!ctx || !origin || map.version !== 2 || !Array.isArray(map.observations) ||
            map.observations.length > 64 || block.node.type.name !== 'paragraph') throw new LatexError(i + 1);
        advance(link.from);
        ({ updated, shifts } = rewriteMeasured(ctx, old, origin, map.observations, link.rendered, body, base.doc.type.schema));
      } else if (link.image) {
        const image = block.node.attrs.omiVisual;
        if (image?.kind !== 'image') throw new LatexError(i + 1);
        updated = changeCaption(old, visualWriter(image.latexLinks, link.id, base.links, true).write(image.caption || '', 'caption'));
      } else if (link.derived && ctx) {
        advance(link.from);
        updated = rewriteDerived(ctx, old, link.rendered, body, base.doc.type.schema, block.compiled ?? body, base.bibliography, writeLinks);
      } else updated = body.replace(/\n/g, linebreak);
    }
    if (link.pdf && (pdfNames.has(link.id) || link.pdf.initial !== link.pdf.page)) {
      if (link.measured) throw new LatexError(i + 1);
      updated = changePdfReference(updated, pdfNames.has(link.id) ? 1 : link.pdf.page, pdfNames.get(link.id));
    }
    const addition = additions.get(i);
    if (addition) {
      const labelled = insertTargetLabel(updated, addition.kind, addition.key);
      if (!labelled) throw new LatexError(i + 1);
      updated = labelled;
    }
    result.push({ from: link.from, to: link.to, updated, shifts });
    cursor = link.to;
  }
  try { restorePairs(source, paired, result); } catch { throw new LatexError(0); }
  return result;
}

function patch(source: string, edits: ReturnType<typeof sourceChanges>) {
  try {
    return latexSlices(source, edits).map(({ raw, binding }) => binding?.updated ?? raw).join('');
  } catch { throw new LatexError(0); }
}

export function updateSource(base: Projection, index: number) {
  const map = sourceMap(base, index);
  if (map.version !== 1) throw new LatexError(0);
  const source = base.blocks[index]!.node.textContent;
  const keys = keyChanges(base, index, map.links.map(link => link.id));
  const changes = sourceChanges(keys.before, index, map, source);
  const updated = keys.apply(patch(source, changes));
  keys.check();
  const targets = base.blocks.slice(index - map.links.length, index);
  if (updated !== source) {
    const replay = importSource(projectLatex(base.doc.type.create(), [], base.bibliography), updated);
    verifyReplay(replay, targets, map.links, base);
  }
  return updated;
}

// Replay assigns new IDs and labels. Compare the public, formatted text
// at each anchor instead, including removals and repeated input files.
function verifyReplay(replay: ReturnType<typeof importSource>, targets: Projection['blocks'], links: Binding[], base: Projection) {
  if (replay.nodes.length !== targets.length) throw new LatexError(0);
  for (const [i, node] of replay.nodes.entries()) {
    const block = targets[i]!;
    if (links[i]?.pdf) {
      const actual = node.attrs.omiVisual;
      const expected = block.node.attrs.omiVisual;
      if (actual?.kind !== 'image' || actual.caption !== (expected.caption ?? '') || actual.src !== expected.src) throw new LatexError(i + 1);
    } else {
      const body = links[i]?.image ? canonical(block.node, base.links) : block.external ?? block.body;
      if (replay.rendered[i] !== digest(body)) throw new LatexError(i + 1);
    }
  }
}

export function exportLatexProject(base: Projection, index: number, original: boolean) {
  return exportLatexPackage(base, index, original).files;
}

export function storedAssets(base: Projection, index: number, map: ProjectMap) {
  const data = base.blocks[index]!.node.attrs.omiLatexAssets;
  if (!map.assets && !data) return { original: [] as LatexAsset[], replacements: [] as LatexAsset[] };
  if (typeof data !== 'string' || data.length > 34 * 1024 * 1024) throw new LatexError(0);
  const decoded = readLatexAttachments(data);
  if (!decoded) throw new LatexError(0);
  const { original, replacements = [] } = decoded as { original: LatexAsset[]; replacements?: LatexAsset[] };
  if (!Array.isArray(original) || !Array.isArray(replacements) ||
      (map.assets ? digest(JSON.stringify(original)) !== map.assets : original.length !== 0)) throw new LatexError(0);
  checkAssets(map.files, original);
  checkAssets(map.files, replacements);
  return { original, replacements };
}

function combined(original: LatexAsset[], replacements: LatexAsset[]) {
  const byName = new Map(original.map(f => [f.name, f]));
  for (const asset of replacements) byName.set(asset.name, asset);
  return [...byName.values()];
}

export function projectAttachments(base: Projection, index: number) {
  const map = sourceMap(base, index);
  if (map.version !== 2) throw new LatexError(0);
  const { original, replacements } = storedAssets(base, index, map);
  const result = combined(original, replacements);
  checkAssets(map.files, result);
  return result;
}

export function linkedPdfFigures(base: Projection, index: number) {
  const map = sourceMap(base, index);
  if (map.version !== 2) throw new LatexError(0);
  return map.links.flatMap((link, i) => {
    if (!link.pdf || !link.image) return [];
    const block = base.blocks[index + 1 - map.files.length - map.links.length + i];
    const visual = block?.node.attrs.omiVisual;
    if (block?.node.attrs.omiBlockId !== link.id || visual?.kind !== 'image') throw new LatexError(i + 1);
    return [{ name: link.image, id: link.id, info: link.pdf, visual, ordinal: i + 1 }];
  });
}

// Keep replacements separate so the original ZIP still recovers the import.
// Replace all uses of a shared picture in one undoable editor transaction.
export function replaceLatexAsset(state: EditorState, base: Projection, index: number, asset: LatexAsset,
  pages: PdfPage[] = [], selection?: { id: string; page: number }) {
  const map = sourceMap(base, index);
  if (state.doc !== base.doc || map.version !== 2) throw new LatexError(0);
  const stored = storedAssets(base, index, map);
  const replacements = selection ? stored.replacements : combined(stored.replacements, [asset]);
  if (selection && !map.links.some(l => l.pdf && l.image === asset.name && l.id === selection.id)) throw new LatexError(0);
  checkAssets(map.files, combined(stored.original, replacements));
  const tr = closeHistory(state.tr);
  const archive = base.blocks[index]!;
  const payload = JSON.stringify({ original: stored.original, replacements });
  let imageBudget = 32 * 1024 * 1024;
  for (const [i, link] of map.links.entries()) {
    if (link.image !== asset.name || (selection && selection.id !== link.id)) continue;
    const block = base.blocks[index + 1 - map.files.length - map.links.length + i];
    const visual = block?.node.attrs.omiVisual;
    const page = link.pdf && pages.find(p => p.name === asset.name && p.page === (selection?.page ?? link.pdf!.page));
    const preview = page ? pdfImage(page) : undefined;
    if (link.pdf) {
      if (!preview || (imageBudget -= preview.src.length) < 0) throw new LatexError(0);
      link.pdf = { ...preview.pdf, initial: link.pdf.initial };
    }
    const mediaType = preview?.mediaType ?? pictureType(asset);
    if (!block || block.node.attrs.omiBlockId !== link.id || visual?.kind !== 'image' || !mediaType) throw new LatexError(0);
    const updated = { ...visual, mediaType, fileName: preview?.fileName ?? visual.fileName, src: preview?.src ?? 'data:' + mediaType + ';base64,' + asset.data };
    delete updated.assetId;
    delete updated.imageEditing;
    tr.setNodeMarkup(block.pos, undefined, { ...block.node.attrs, omiVisual: updated });
  }
  const metadata = JSON.stringify(map);
  if (metadata.length > limit) throw new LatexError(0);
  tr.setNodeMarkup(archive.pos, undefined, { ...archive.node.attrs, omiLatexMap: metadata, omiLatexAssets: payload });
  tr.doc.check();
  return tr;
}

function linkedBibliography(base: Projection, index: number, files: LatexFile[], refs: ProjectMap['files'], names: Set<string>) {
  if (!base.bibliography || !names.size) return;
  try { return bibliographyChanges(files, names, refs, base.bibliography, base.blocks[index]!.node.attrs.omiLatexRecords); }
  catch { throw new LatexError(0); }
}

export function linkedTargets(base: Projection, index: number) {
  const map = sourceMap(base, index);
  const end = map.version === 2 ? index + 1 - map.files.length : index;
  const ids = new Set(base.blocks.slice(end - map.links.length, end).map(block => destination(block.node)?.id));
  const sources = new Set(map.links.map(link => link.id));
  const labels = (base.crossData.namedAnchors ?? []).filter(a => a.source?.format === 'latex' && ids.has(a.targetId));
  const references = (base.crossData.crossReferences ?? []).filter(item => sources.has(item.sourceBlockId));
  return { labels, references };
}

export function linkedDatabases(base: Projection, index: number) {
  const map = sourceMap(base, index);
  if (map.version !== 2) return [];
  const { files } = exportLatexPackage(base, index, true);
  const project = sourceGraph(files, map.main);
  return linkedBibliography(base, index, files, map.files, project.bibliographies)?.databases ?? [];
}

export function exportLatexPackage(base: Projection, index: number, original: boolean,
  edits = new Map<string, Uint8Array>()) {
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
  const stored = storedAssets(base, index, map);
  if (original) return { files: originalFiles(base, index, map), assets: stored.original };
  const assets = combined(stored.original, stored.replacements);
  checkAssets(files, assets);
  const replaced = new Map<string, LatexAsset>();
  const extra: LatexAsset[] = [];
  const generated = new Map<string, string>();
  const pdfNames = new Map<string, string>();
  const pdfPages: PdfPage[] = [];
  const names = new Set([...files, ...assets].map(a => a.name.normalize().toLowerCase()));
  const dir = map.main.slice(0, map.main.lastIndexOf('/') + 1);
  let next = 0;
  for (const [i, link] of map.links.entries()) {
    if (!link.image) continue;
    const asset = assets.find(a => a.name === link.image);
    const visual = base.blocks[first - map.links.length + i]?.node.attrs.omiVisual;
    if (!asset || visual?.kind !== 'image') throw new LatexError(i + 1);
    if (link.pdf) {
      const data = decodeDataUrl(visual.src);
      if (!data || !/\.pdf$/i.test(asset.name) || data.mediaType !== visual.mediaType) throw new LatexError(i + 1);
      const changed = sha256HexSync(data.bytes) !== link.pdf.digest;
      let name = asset.name;
      if (changed) {
        const bytes = edits.get(link.id);
        if (!bytes || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-' ||
            !new TextDecoder().decode(bytes.slice(-1024)).includes('%%EOF')) throw new LatexError(i + 1);
        const key = asset.name + ':' + link.pdf.page + ':' + sha256HexSync(bytes);
        let spec = generated.get(key);
        if (!spec) {
          do { spec = 'omi-figure-' + (++next) + '.pdf'; } while (names.has((dir + spec).normalize().toLowerCase()));
          names.add((dir + spec).normalize().toLowerCase());
          extra.push(latexAsset(dir + spec, bytes));
          generated.set(key, spec);
        }
        name = dir + spec;
        pdfNames.set(link.id, spec);
      }
      pdfPages.push({ ...link.pdf, name, src: visual.src, ...(changed && { page: 1, count: 1 }) });
      continue;
    }
    const changed = changedImage(asset, visual);
    const prior = replaced.get(asset.name);
    if (prior && prior.digest !== changed.digest) throw new LatexError(i + 1);
    replaced.set(asset.name, changed);
  }
  const current = [...assets.map(a => replaced.get(a.name) ?? a), ...extra];
  checkAssets(files, current);
  const project = sourceGraph(files, map.main);
  const library = linkedBibliography(base, index, files, map.files, project.bibliographies);
  const keys = keyChanges(base, first, map.links.map(link => link.id), library);
  const changes = sourceChanges(keys.before, first, map, project.source, pdfNames, project.origin);
  const perFile = new Map<string, Map<number, typeof changes[number]>>();
  for (const { from, to, updated, shifts } of changes) {
    const origin = project.origin(from, to);
    if (!origin) throw new LatexError(0);
    const entries = perFile.get(origin.name) ?? new Map<number, typeof changes[number]>();
    const prior = entries.get(origin.from);
    // Compare unchanged occurrences too. Editing just one occurrence of
    // a repeated input must never rewrite all the others by accident.
    if (prior && (prior.to !== origin.to || prior.updated !== updated)) throw new LatexError(0);
    entries.set(origin.from, { from: origin.from, to: origin.to, updated, shifts });
    perFile.set(origin.name, entries);
  }
  const output = files.map(({ name, source }, i) => {
    const db = library?.databases.find(item => item.ref === map.files[i]);
    if (db && library) {
      try { return updateBibliography(db, library); }
      catch { throw new LatexError(0); }
    }
    const edits = perFile.get(name);
    const next = edits ? patch(source, [...edits.values()].sort((a, b) => a.from - b.from)) : source;
    return { name, source: project.used.includes(name) ? keys.apply(next) : next };
  });
  keys.check();
  // Re-run the complete dependency graph as well as local argument checks.
  // A new declaration, changed include boundary or lost block is a conflict.
  if (output.some((f, i) => f.source !== files[i]!.source)) {
    const empty = projectLatex(base.doc.type.create(), [], base.bibliography);
    const observations = map.observations ?? [];
    if (!Array.isArray(observations) || observations.length > 64) throw new LatexError(0);
    readMeasurements(observations, observations.map((o, i) => [i, o.value]));
    const shifted = observations.map(o => {
      let from = o.from;
      for (const e of perFile.get(o.name)?.values() ?? []) {
        if (e.to <= o.from) from += e.updated.length - (e.to - e.from);
        else from += e.shifts?.get(o.from) ?? 0;
      }
      return { ...o, from };
    });
    const replay = importLatexProject(empty, output, map.main, { assets: current, observations: shifted, pdfPages });
    const targets = base.blocks.slice(first - map.links.length, first);
    // A native note citation must not degrade to a literal mark on replay.
    // The rendered TeX would be identical even with a missing record.
    if (replay.resolvedTargets) for (const block of targets) {
      for (const node of block.kept.values()) {
        if (node.type.name !== 'omiNote') continue;
        const citations = base.notes.get(node.attrs.noteId)?.noteCitations;
        if (citations?.some(c => !replay.resolvedTargets!.has(c.target))) throw new LatexError(0);
      }
    }
    verifyReplay(replay, targets, map.links, base);
  }
  return { files: output, assets: current };
}

// Resolve local asset-backed pictures without ever reading an external URL.
// Work on an export-only copy, leaving the authoring nodes and history alone.
export async function resolveLatexImages(base: Projection, load: (id: string) => Promise<Uint8Array | undefined>, index?: number) {
  const blocks = base.blocks.slice();
  let budget = 12 * 1024 * 1024;
  const wanted = new Set<string>();
  if (index !== undefined) for (const link of sourceMap(base, index).links) if (link.image) wanted.add(link.id);
  for (const [i, block] of blocks.entries()) {
    const node = block.node;
    const image = node.attrs.omiVisual;
    if (image?.kind !== 'image' || !image.assetId || (index !== undefined && !wanted.has(node.attrs.omiBlockId))) continue;
    const bytes = await load(image.assetId);
    if (!bytes && image.src?.startsWith('data:')) continue;
    if (!bytes || (budget -= bytes.length) < 0) throw new LatexError(i + 1);
    const data = latexAsset('picture.bin', bytes).data;
    const visual = { ...image, src: 'data:' + image.mediaType + ';base64,' + data };
    blocks[i] = { ...block, node: node.type.createChecked({ ...node.attrs, omiVisual: visual }) };
  }
  return { ...base, blocks };
}

// A portable, editable main.tex and its visible pictures. Do not copy
// hidden listings, private project files, authoring history or annotations.
export function manuscriptFiles(base: Projection, pdfs = new Map<number, Uint8Array>()) {
  const assets: LatexAsset[] = [];
  const parts = [base.source.slice(0, base.source.indexOf('\\begin{document}') + '\\begin{document}'.length)];
  for (const [i, block] of base.blocks.entries()) {
    const visual = block.node.attrs.omiVisual;
    if (visual?.kind !== 'image') {
      if (!block.locked) parts.push(block.label ? labelledBody(block.body, block.label.kind, block.label.key) : block.body);
      continue;
    }
    const pdf = visual.mediaType === 'image/svg+xml' ? pdfs.get(i) : undefined;
    const ext = pdf ? 'pdf' : visual.mediaType === 'image/png' ? 'png' : visual.mediaType === 'image/jpeg' ? 'jpg' : '';
    if (!ext) throw new LatexError(i + 1);
    const name = 'figures/omi-' + (i + 1) + '.' + ext;
    const data = decodeDataUrl(visual.src);
    if (!data || data.mediaType !== visual.mediaType) throw new LatexError(i + 1);
    const asset = latexAsset(name, pdf ?? data.bytes);
    if (pdf ? !asset.data.startsWith('JVBERi0') : !pictureType(asset)) throw new LatexError(i + 1);
    assets.push(asset);
    parts.push('\\begin{figure}[htbp]\n\\centering\n\\includegraphics[width=\\linewidth]{' + name +
      '}\n\\caption{' + visualWriter(visual.latexLinks, block.node.attrs.omiBlockId, base.links).write(visual.caption ?? '', 'caption') + '}' + (block.label ? '\\label{' + block.label.key + '}' : '') + '\n\\end{figure}');
  }
  parts.push('\\end{document}');
  const files = [{ name: 'main.tex', source: parts.join('\n\n') }];
  validateLatexFiles(files);
  checkAssets(files, assets);
  return { files, assets };
}
