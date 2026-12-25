import { Fragment, type Mark, type Node, type Schema } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import type { EditorState } from '@tiptap/pm/state';
import { escapeLatexText } from '../services/latexEscaping';
import { renderLatexMath } from '../model/equationRendering';

const header = String.raw`\documentclass[11pt,a4paper]{article}
\usepackage{amsmath,amssymb,graphicx}
\usepackage{iftex}
\ifPDFTeX\usepackage[T1]{fontenc}\usepackage{lmodern}\fi
\newcommand{\OMIkeep}[2]{#2}
\begin{document}
`;
const footer = '\n\\end{document}';
const levels = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'];
const commands = new Map([['bold', 'textbf'], ['italic', 'textit'], ['underline', 'underline'], ['code', 'texttt']]);
const escapes = new Map([...'\\#$%&_{}~^'].map(c => [escapeLatexText(c), c]));
const limit = 2 * 1024 * 1024;
type Block = { node: Node; pos: number; body: string; locked: boolean; kept: Map<string, Node> };
export type Projection = { doc: Node; source: string; blocks: Block[] };
export type Change = { pos: number; original?: Node; nodes: Node[] };
export type Plan = { changes: Change[]; visual: boolean };
export class LatexError extends Error {
  block: number;
  constructor(block: number) { super('Unsupported or protected LaTeX'); this.block = block; }
}

function inline(node: Node, kept: Map<string, Node>) {
  let text = '';
  node.forEach(child => {
    if (child.isText && child.marks.every(mark => commands.has(mark.type.name) && !Object.keys(mark.attrs).length)) {
      let value = escapeLatexText(child.text!);
      for (const mark of child.marks) value = '\\' + commands.get(mark.type.name) + '{' + value + '}';
      text += value;
    } else {
      // Preserve the actual inline node and its attributes, including linked
      // citations, review anchors and marks outside the reversible vocabulary.
      const token = '\\OMIkeep{' + kept.size + '}{' + escapeLatexText(child.textContent) + '}';
      kept.set(token, child);
      text += token;
    }
  });
  return text;
}

export function projectLatex(doc: Node): Projection {
  const blocks: Block[] = [];
  let source = header;
  doc.forEach((node, pos) => {
    const kept = new Map<string, Node>();
    let body: string, locked = false;
    const visual = node.attrs.omiVisual;
    const level = levels[node.attrs.level - 1];
    if (node.type.name === 'paragraph') body = inline(node, kept);
    else if (node.type.name === 'heading' && level) body = '\\' + level + '{' + inline(node, kept) + '}';
    else if (node.type.name === 'omiVisualBlock' && visual?.kind === 'equation' && visual.notation === 'latex' &&
        !/^\s*% OMI:|\\end\{document\}/m.test(visual.source)) body = '\\[\n' + visual.source + '\n\\]';
    else {
      locked = true;
      body = '% OMI ' + node.type.name + ' ' + (visual?.kind ?? '') + ' [preserved]';
    }
    blocks.push({ node, pos, body, locked, kept });
    source += '% OMI:' + blocks.length + '\n' + body + '\n\n';
    if (source.length > limit || blocks.length > 10000) throw new LatexError(blocks.length);
  });
  return { doc, source: source + footer, blocks };
}

// Parse a small reversible grammar. Never interpret TeX as HTML or run
// expansion while converting it to manuscript content.
function parseInline(text: string, schema: Schema, kept: Map<string, Node>, block: number) {
  const tokens = [...kept.entries()];
  let offset = 0, used = 0;
  function parse(marks: readonly Mark[]): Node[] {
    const result: Node[] = [];
    let plain = '';
    function flush() {
      if (plain) result.push(schema.text(plain, marks));
      plain = '';
    }
    while (offset < text.length) {
      const c = text[offset]!;
      if (c === '}') {
        if (!marks.length) throw new LatexError(block);
        offset++; flush(); return result;
      }
      if (c === '\\') {
        const escape = [...escapes].find(([key]) => text.startsWith(key, offset));
        if (escape) { plain += escape[1]; offset += escape[0].length; continue; }
        flush();
        const token = tokens[used];
        if (token && !marks.length && text.startsWith(token[0], offset)) {
          result.push(token[1]); used++; offset += token[0].length; continue;
        }
        const found = [...commands].find(([, name]) => text.startsWith('\\' + name + '{', offset));
        if (!found || !schema.marks[found[0]] || marks.some(m => m.type.name === found[0])) throw new LatexError(block);
        const next = schema.mark(found[0]).addToSet(marks);
        if (next.length !== marks.length + 1) throw new LatexError(block);
        offset += found[1].length + 2;
        for (const node of parse(next)) result.push(node);
      } else {
        if ('{#$%&_~^'.includes(c) || c === '\0') throw new LatexError(block);
        plain += c === '\n' ? ' ' : c;
        offset++;
      }
    }
    if (marks.length) throw new LatexError(block);
    flush(); return result;
  }
  const nodes = parse([]);
  if (used !== tokens.length) throw new LatexError(block);
  return Fragment.fromArray(nodes);
}

function decode(source: string, schema: Schema, block: number, original?: Block): Node {
  const node = original?.node;
  if (original?.locked) throw new LatexError(block);
  const id = node?.attrs.omiBlockId || crypto.randomUUID();
  const attrs = { omiBlockId: id, omiAnchorId: id };
  if (source.startsWith('\\[') && source.endsWith('\\]')) {
    if (node && node.type.name !== 'omiVisualBlock') throw new LatexError(block);
    const value = source.slice(2, -2).trim();
    if (renderLatexMath(value).error) throw new LatexError(block);
    return schema.nodes.omiVisualBlock!.createChecked({
      ...(node?.attrs ?? attrs), omiBlockType: 'equation',
      omiVisual: { ...node?.attrs.omiVisual, kind: 'equation', notation: 'latex', latex: value, source: value },
    });
  }
  const head = /^\\(section|subsection|subsubsection|paragraph|subparagraph)\{([\s\S]*)\}$/.exec(source);
  const type = head ? 'heading' : 'paragraph';
  if (node && node.type.name !== type) throw new LatexError(block);
  const content = parseInline(head?.[2] ?? source, schema, original?.kept ?? new Map(), block);
  const level = head ? levels.indexOf(head[1]!) + 1 : undefined;
  const section = head ? node?.attrs.omiSectionId ?? crypto.randomUUID() : null;
  return schema.nodes[type]!.createChecked({ ...(node?.attrs ?? { ...attrs, omiBlockType: type }),
    ...(head && { level, omiSectionId: section, omiAnchorId: section }) }, content, node?.marks);
}

function splitBody(source: string) {
  return source.split(/\n[ \t]*\n+/).map(item => item.trim()).filter(Boolean);
}

export function planLatex(base: Projection, source: string): Plan {
  if (source.length > limit + footer.length || !source.startsWith(header) || !source.endsWith(footer)) throw new LatexError(0);
  const body = source.slice(header.length, -footer.length);
  const markers = [...body.matchAll(/^% OMI:(\d+)\n/gm)];
  if (markers.length !== base.blocks.length || markers[0]?.index !== 0) throw new LatexError(0);
  const changes: Change[] = [];
  let count = base.blocks.length;
  for (const [i, block] of base.blocks.entries()) {
    const marker = markers[i]!;
    if (marker[1] !== String(i + 1)) throw new LatexError(i + 1);
    const raw = body.slice(marker.index + marker[0].length, markers[i + 1]?.index).replace(/\n+$/, '');
    if (raw === block.body) continue;
    const parts = raw.split(/\n[ \t]*\n+/);
    count += parts.length - 1;
    if (count > 10000) throw new LatexError(i + 1);
    const first = parts.shift()!;
    const nodes = [first === block.body ? block.node : decode(first, base.doc.type.schema, i + 1, block)];
    for (const part of parts) if (part.trim()) nodes.push(decode(part.trim(), base.doc.type.schema, i + 1));
    if (nodes.length > 1 || !nodes[0]!.eq(block.node)) changes.push({ pos: block.pos, original: block.node, nodes });
  }
  return { changes, visual: changes.some(change => change.nodes.some(n => n.type.name === 'omiVisualBlock')) };
}

// External documents append to the current editor. Never replace the active
// study or accept an unsupported preamble as a complete semantic conversion.
export function appendLatex(base: Projection, source: string) {
  if (source.length > limit || source.includes('\0')) throw new LatexError(0);
  const start = '\\begin{document}', end = '\\end{document}';
  const offset = source.indexOf(start);
  const trimmed = source.trimEnd();
  const body = offset >= 0 && trimmed.endsWith(end) ? trimmed.slice(offset + start.length, -end.length) : source;
  const parts = splitBody(body.replace(/^(\\(?:sub)*section\{[^\n]*\})[ \t]*$/gm, '\n\n$1\n\n'));
  if (!parts.length || parts.length > 10000 || parts.some(p => /^% OMI:/m.test(p))) throw new LatexError(0);
  const result = base.source.slice(0, -footer.length) + parts.join('\n\n') + '\n\n' + footer;
  planLatex(base, result);
  return result;
}

export function latexTransaction(state: EditorState, base: Projection, plan: Plan) {
  if (state.doc !== base.doc || !plan.changes.length) return;
  const tr = closeHistory(state.tr);
  for (const change of [...plan.changes].reverse()) {
    const original = change.original!;
    tr.replaceWith(change.pos, change.pos + original.nodeSize, change.nodes);
  }
  tr.doc.check();
  return tr;
}
