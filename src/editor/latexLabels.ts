import type { Node } from '@tiptap/pm/model';
import { crossIndex, labelKey, type CrossData, type LatexDestination } from '../model/latexCrossReferences';
import { createNamedAnchor } from '../model/namedAnchors';
import { group, type latexContext, MacroLimit } from './latexMacros';
import type { regions } from './latexStructures';

export function destination(node: Node): LatexDestination | undefined {
  if (node.type.name === 'heading' && node.attrs.omiSectionId) return { id: node.attrs.omiSectionId, kind: 'section' };
  const visual = node.attrs.omiVisual;
  if (node.type.name !== 'omiVisualBlock' || !node.attrs.omiBlockId || !visual) return;
  if (visual.kind === 'image' || visual.kind === 'table' || (visual.kind === 'equation' && visual.notation === 'latex')) {
    return { id: node.attrs.omiBlockId, kind: visual.kind === 'image' ? 'figure' : visual.kind };
  }
}

export function documentLinks(doc: Node, data: CrossData) {
  const targets: LatexDestination[] = [];
  doc.forEach(node => {
    const target = destination(node);
    if (target) targets.push(target);
  });
  return crossIndex(data, targets);
}

// A star makes a float span columns but suppresses an equation number.
// Use the same exact environment names for discovery and writeback.
function numberedEnvironment(text: string): 'equation' | 'figure' | 'table' | undefined {
  if (text.startsWith('\\begin{equation}')) return 'equation';
  if (/^\\begin\{figure\*?\}/.test(text)) return 'figure';
  if (/^\\begin\{table\*?\}/.test(text)) return 'table';
}

// Only a numbered heading, an equation or a caption can own a label.
// Positions act as temporary IDs until all forward targets have been decoded.
export function scanLabels(ctx: ReturnType<typeof latexContext>, ranges: ReturnType<typeof regions>, exclude = new Set<number>()) {
  const index = crossIndex();
  const skipped = new Set<string>();
  const seen = new Set<string>();
  const byPosition = new Map<number, string>();
  const separate = new Set<number>();
  let previous: LatexDestination | undefined, previousEnd = 0, count = 0;
  for (const { from, to, conditional } of ranges) {
    const text = ctx.visible.slice(from, to);
    const heading = /^\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(?=\s*[{[])/.test(text);
    const kind = heading ? 'section' : numberedEnvironment(text);
    let target: LatexDestination | undefined = kind ? { id: String(from), kind } : undefined;
    if (/^\\label\s*\{[^{}\n]+\}$/.test(text) && previous?.kind === 'section' && !ctx.visible.slice(previousEnd, from).trim()) {
      separate.add(from);
      target = previous;
    }
    previous = target;
    previousEnd = to;
    if (!text.includes('\\label') || /^\\begin\{(?:verbatim\*?|lstlisting|minted)\}/.test(text) || conditional || ctx.opaque.has(from)) continue;
    const tokens = /\\([a-zA-Z@]+|.)|[{}]/g;
    let token, depth = 0, caption = false;
    while ((token = tokens.exec(text))) {
      if (token[0] === '{') depth++;
      if (token[0] === '}') depth--;
      if (!depth && token[1] === 'caption') caption = true;
      if (token[1] !== 'label') continue;
      if (++count > 2000) throw new MacroLimit();
      let arg;
      try { arg = group(text, tokens.lastIndex); } catch { break; }
      tokens.lastIndex = arg.to;
      const key = arg.value;
      if (!labelKey.test(key)) continue;
      if (seen.has(key) || !target || depth || exclude.has(Number(target.id)) ||
          (['figure', 'table'].includes(target.kind) && !caption)) skipped.add(key);
      seen.add(key);
      if (!target || skipped.has(key)) continue;
      const prior = byPosition.get(Number(target.id));
      if (prior) { skipped.add(prior); skipped.add(key); continue; }
      byPosition.set(Number(target.id), key);
      index.targets.set(key, target);
      index.keys.set(target.id, key);
    }
  }
  for (const key of skipped) {
    const target = index.targets.get(key);
    if (target) index.keys.delete(target.id);
    index.targets.delete(key);
  }
  return { index, skipped, separate };
}

export function bindLabels(labels: ReturnType<typeof scanLabels>, nodes: Map<number, Node>, data: CrossData) {
  const names = new Set(data.namedAnchors?.map(a => a.name.toLowerCase()));
  const failed = new Set<number>();
  const namedAnchors = [];
  const resolved = new Map<string, string>();
  for (const [key, pending] of labels.index.targets) {
    const node = nodes.get(Number(pending.id));
    const target = node && destination(node);
    if (!target || target.kind !== pending.kind) {
      failed.add(Number(pending.id));
      labels.skipped.add(key);
      continue;
    }
    resolved.set(pending.id, target.id);
    let name = key, suffix = 1;
    while (names.has(name.toLowerCase())) name = key + ' (' + ++suffix + ')';
    names.add(name.toLowerCase());
    namedAnchors.push(createNamedAnchor({ name, targetId: target.id, targetKind: target.kind === 'section' ? 'section' : 'block',
      source: { format: 'latex', originalName: key } }));
  }
  return { namedAnchors, resolved, failed };
}

// The source-map digest covers the undecorated body. The linked .tex view
// uses real TeX counters, with a reversible wrapper around the editable part.
export function labelledBody(body: string, kind: string, key: string) {
  const label = '\\label{' + key + '}';
  if (kind === 'section') return body + label;
  if (kind === 'equation') return '\\begin{equation}' + body.slice(2, -2) + label + '\n\\end{equation}';
  if (kind === 'figure') return body.replace(/\n\\end\{figure\}$/, label + '\n\\end{figure}');
  const [table, caption] = body.split('\n\\par ');
  return '\\begin{table}[htbp]\n' + table + '\n\\caption{' + (caption ?? '') + '}' + label + '\n\\end{table}';
}

export function editableBody(raw: string, kind: string, key: string, hasCaption: boolean) {
  const label = '\\label{' + key + '}';
  let body: string;
  if (kind === 'section') body = raw.slice(0, -label.length);
  else if (kind === 'equation') body = '\\[' + raw.slice('\\begin{equation}'.length, -(label + '\n\\end{equation}').length) + '\\]';
  else if (kind === 'figure') body = raw.replace(label + '\n\\end{figure}', '\n\\end{figure}');
  else {
    const [table, caption] = raw.slice('\\begin{table}[htbp]\n'.length, -('}' + label + '\n\\end{table}').length).split('\n\\caption{');
    body = table + (hasCaption ? '\n\\par ' + caption : '');
  }
  if (labelledBody(body, kind, key) !== raw) throw Error('protected label');
  return body;
}

// Adding a new native reference may require a new label in the original.
// Never change counters, promote unnumbered environments or label a macro.
export function insertTargetLabel(raw: string, kind: string, key: string) {
  if (!labelKey.test(key) || raw.includes('\\label') || raw.includes('%')) return;
  const label = '\\label{' + key + '}';
  if (kind === 'section' && /^\\(?:part|chapter|section|subsection|subsubsection)\s*[{[]/.test(raw)) return raw + label;
  if (numberedEnvironment(raw) !== kind) return;
  if (kind === 'equation') {
    const end = '\\end{equation}';
    if (raw.endsWith(end)) return raw.slice(0, -end.length) + label + end;
    return;
  }
  const captions = [...raw.matchAll(/\\caption\s*\{/g)];
  if (captions.length !== 1) return;
  const at = group(raw, captions[0]!.index + '\\caption'.length).to;
  return raw.slice(0, at) + label + raw.slice(at);
}
