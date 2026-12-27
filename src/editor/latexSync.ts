import type { Node } from '@tiptap/pm/model';
import type { LatexReview } from './latexDraft';
import { projectLatex, type Plan, type Projection } from './latexManuscript';
import { destination } from './latexLabels';
import { originalFiles, sourceMap, storedAssets, type SourceMap, type ProjectMap } from './latexSource';
import { readLatexMap } from '../model/latexAuthoringProfile';
import { sha256HexSync } from '../model/stateDigest';

const digest = (s: string) => sha256HexSync(new TextEncoder().encode(s));
function conflict(): never { throw Error('LaTeX sync conflict'); }

// Match unchanged boundaries first. An insertion/deletion must have a unique
// position. Do not silently transfer an anchor to a different paragraph.
function align(before: string[], after: string[]) {
  let left = 0, right = 0;
  while (left < Math.min(before.length, after.length) && before[left] === after[left]) left++;
  while (right < Math.min(before.length, after.length) - left &&
    before[before.length - right - 1] === after[after.length - right - 1]) right++;
  const removed = before.length - left - right;
  const added = after.length - left - right;
  if (added && removed && added !== removed) conflict();
  if (added !== removed && left && before[before.length - right - 1] === after[after.length - right - 1]) conflict();
  const prior = new Set(before.slice(left, before.length - right));
  for (let i = left; i < after.length - right; i++) {
    if (before[i] !== after[i] && prior.has(after[i]!)) conflict();
  }
  return { left, removed, added };
}

function attached(node: Node) {
  let linked = !!node.attrs.omiVisual?.latexLinks;
  node.descendants(child => {
    if (['omiNote', 'omiCitation', 'omiCrossReference'].includes(child.type.name)) linked = true;
  });
  return linked;
}

// A fresh import assigns new identifiers to every inline note and reference.
// Restore existing atoms in order, then prove that projecting those exact
// atoms reproduces the draft. Never trust a matching count alone.
function preserveAtoms(base: Projection, previous: Node, node: Node, expected: string) {
  if (!attached(previous) && !attached(node)) return node.content;
  if (node.type.name !== 'paragraph' || previous.type !== node.type) conflict();
  const atom = (n: Node) => ['omiNote', 'omiCitation', 'omiCrossReference'].includes(n.type.name);
  const old = previous.content.content.filter(atom);
  let index = 0;
  const content = node.content.content.map(child => {
    if (!atom(child)) return child;
    const existing = old[index++];
    if (!existing || existing.type !== child.type) conflict();
    return existing;
  });
  if (old.length !== index) conflict();
  const replacement = previous.type.createChecked(previous.attrs, content);
  const doc = base.doc.type.create(null, [replacement]);
  const projected = projectLatex(doc, [...base.notes.values()], base.bibliography, base.crossData, base.links).blocks[0]!;
  if (projected.external === undefined || digest(projected.external) !== expected) conflict();
  return replacement.content;
}

function labels(review: LatexReview) {
  const targets = new Map(review.data.plan.links?.namedAnchors.map(a => [a.targetId, a.source?.originalName]));
  return review.data.nodes.map(node => targets.get(destination(node)?.id ?? ''));
}

/** Both reviews belong to the same captured editor session. The first is a
 * verified export including manuscript edits, not a second import to append.
 * The caller checks the live document/authority again before dispatch. */
export function planLatexSync(base: Projection, index: number, baseline: LatexReview, draft: LatexReview) {
  const map = sourceMap(base, index);
  const original = originalFiles(base, index, map);
  if (map.version === 2 && (map.main !== draft.input.main ||
      map.files.some((f, i) => /\.bib$/i.test(f.name) && digest(draft.input.files[i]?.source ?? '') !== f.digest))) conflict();
  const first = index + 1 - original.length;
  const start = first - map.links.length;
  const old = base.blocks.slice(start, first);
  const before = baseline.data, after = draft.data;
  if (start < 0 || baseline.input.main !== draft.input.main || draft.input.single !== (map.version === 1) ||
      draft.input.files.length !== original.length || draft.input.sourceIds || baseline.input.sourceIds ||
      draft.input.assets !== baseline.input.assets || draft.missingPages || baseline.missingPages ||
      map.links.length !== before.nodes.length || map.links.some((link, i) => old[i]?.node.attrs.omiBlockId !== link.id || link.measured) ||
      draft.dependencies.some(item => !['external','excluded'].includes(item.reason)) ||
      after.issues.some(item => item.reason === 'limit') || after.labelsReview.skipped.length ||
      draft.input.files.some((f, i) => f.name !== original[i]!.name ||
        (/\.bib$/i.test(f.name) && f.source !== baseline.input.files[i]?.source))) conflict();
  const appended = after.plan.changes.at(-1)?.nodes.slice(after.nodes.length);
  const next = readLatexMap(appended?.at(-1)?.attrs.omiLatexMap) as SourceMap | ProjectMap | undefined;
  if (!next || next.version !== map.version || !appended || appended.length !== original.length ||
      next.links.length !== after.nodes.length || (next.version === 2 && next.observations?.length)) conflict();
  const { left, removed, added } = align(before.rendered, after.rendered);
  if (removed > added && (after.preserved.length !== before.preserved.length ||
      after.preserved.some((p, i) => p.raw !== before.preserved[i]?.raw))) conflict();
  const priorLabels = labels(baseline), nextLabels = labels(draft);
  const plan: Plan = { changes: [], visual: false };
  const existing = new Set(base.blocks.map(block => block.node.attrs.omiBlockId));
  const protect = new Set([...(base.crossData.namedAnchors ?? []), ...(base.crossData.crossReferences ?? [])].map(a => a.targetId));
  let changed = 0;
  const inserted: Node[] = [];
  for (const [i, node] of after.nodes.entries()) {
    if (added && !removed && i >= left && i < left + added) {
      if (attached(node) || nextLabels[i] || existing.has(node.attrs.omiBlockId)) conflict();
      inserted.push(node);
      plan.visual ||= node.type.name === 'omiVisualBlock';
      continue;
    }
    const j = i < left ? i : i + removed - added;
    const block = old[j] ?? conflict();
    if (nextLabels[i] !== priorLabels[j]) conflict();
    next.links[i]!.id = block.node.attrs.omiBlockId;
    if (after.rendered[i] === before.rendered[j] && node.type === block.node.type &&
        node.attrs.omiVisual?.src === before.nodes[j]?.attrs.omiVisual?.src) continue;
    // Keep block/section identity and local paragraph style. An existing note
    // or citation belongs to its original anchor, never to the re-import IDs.
    if (node.type !== block.node.type || block.locked ||
        block.node.attrs.omiVisual?.kind !== node.attrs.omiVisual?.kind ||
        block.node.attrs.omiVisual?.kind === 'image') conflict();
    const attrs = { ...block.node.attrs };
    if (node.type.name === 'heading') attrs.level = node.attrs.level;
    if (node.type.name === 'omiVisualBlock') {
      attrs.omiVisual = { ...attrs.omiVisual, ...node.attrs.omiVisual };
      plan.visual = true;
    }
    const content = preserveAtoms(base, block.node, node, after.rendered[i]!);
    const replacement = node.type.createChecked(attrs, content, block.node.marks);
    plan.changes.push({ pos: block.pos, original: block.node, nodes: [replacement] });
    changed++;
  }
  if (!added && removed) for (let i = left; i < left + removed; i++) {
    const block = old[i]!;
    if (attached(block.node) || block.locked || priorLabels[i] || block.node.type.name !== 'paragraph' ||
        protect.has(block.node.attrs.omiBlockId) || [...base.notes.values()].some(n => n.targetBlockId === block.node.attrs.omiBlockId)) conflict();
    plan.changes.push({ pos: block.pos, original: block.node, nodes: [] });
  }
  if (inserted.length) plan.changes.push({ pos: base.blocks[start + left]!.pos, nodes: inserted });

  // Preserve the very first source and attachment set across successive
  // synchronizations. Existing source IDs also own bibliography records.
  next.importedFiles = original.map(f => ({ ...f, digest: digest(f.source) }));
  if (next.version === 2 && map.version === 2) {
    next.files.forEach((f, i) => { f.id = map.files[i]!.id; });
    const assets = storedAssets(base, index, map);
    if (draft.input.assets.length !== assets.original.length + assets.replacements.filter(a =>
      !assets.original.some(b => a.name === b.name)).length ||
      draft.input.assets.some(a => (assets.replacements.find(b => b.name === a.name) ??
        assets.original.find(b => b.name === a.name))?.digest !== a.digest)) conflict();
    next.assets = map.assets;
  }
  const metadata = JSON.stringify(next);
  if (!readLatexMap(metadata)) conflict();
  for (const [i, node] of appended.entries()) {
    const block = base.blocks[first + i]!;
    const attrs = { ...block.node.attrs, omiLatexMap: first + i === index ? metadata : null };
    const replacement = block.node.type.createChecked(attrs, node.content);
    if (!block.node.eq(replacement)) plan.changes.push({ pos: block.pos, original: block.node, nodes: [replacement] });
  }
  return { plan, changed, added: Math.max(0, added - removed), removed: Math.max(0, removed - added) };
}
