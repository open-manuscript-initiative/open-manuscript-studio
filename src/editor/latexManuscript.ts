import { Fragment, type Mark, type Node, type Schema } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import type { EditorState } from '@tiptap/pm/state';
import type { OmiAnnotation } from '../types/omi';
import { isPublicPublicationNote } from '../model/publicationAnnotations';
import { escapeLatexText, escapeLatexUrl } from '../services/latexEscaping';
import { renderLatexMath } from '../model/equationRendering';

const header = String.raw`\documentclass[11pt,a4paper]{article}
\usepackage{amsmath,amssymb,graphicx}
\IfFileExists{ulem.sty}{\usepackage[normalem]{ulem}}{}
\providecommand{\sout}[1]{\leavevmode\begingroup\setbox0=\hbox{#1}\rlap{\raisebox{.5ex}{\rule{\wd0}{.4pt}}}\box0\endgroup}
\usepackage{hyperref}
\usepackage{iftex}
\ifPDFTeX\usepackage[T1]{fontenc}\usepackage{lmodern}\fi
\newcommand{\OMIkeep}[2]{#2}
\begin{document}
`;
const footer = '\n\\end{document}';
const levels = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'];
const commands = new Map([['bold', 'textbf'], ['italic', 'textit'], ['omiUnderline', 'underline'], ['underline', 'underline'], ['code', 'texttt'],
  ['omiSuperscript', 'textsuperscript'], ['omiSubscript', 'textsubscript'], ['omiSmallCaps', 'textsc'], ['strike', 'sout']]);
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

function inline(node: Node, kept: Map<string, Node>, notes: Map<string, string>) {
  let text = '';
  node.forEach(child => {
    if (child.isText && child.marks.every(mark => commands.has(mark.type.name) && Object.values(mark.attrs).every(value => value == null))) {
      let value = escapeLatexText(child.text!);
      for (const mark of child.marks) value = '\\' + commands.get(mark.type.name) + '{' + value + '}';
      text += value;
    } else {
      // Preserve the actual inline node and its attributes, including linked
      // citations, review anchors and marks outside the reversible vocabulary.
      let visible = escapeLatexText(child.textContent);
      const note = child.type.name === 'omiNote' && notes.get(child.attrs.noteId);
      const link = child.marks.find(m => m.type.name === 'omiLink');
      if (note) visible = '\\footnote{' + escapeLatexText(note) + '}';
      else if (['omiCitation', 'omiCrossReference'].includes(child.type.name)) visible = escapeLatexText(String(child.attrs.label ?? ''));
      else if (child.type.name === 'hardBreak') visible = child.attrs.omiBreakType === 'page' ? '\\newpage{}' : '\\newline{}';
      else if (link && /^https?:\/\/[^\s{}\\%#]+$/i.test(link.attrs.href)) {
        visible = '\\href{' + escapeLatexUrl(link.attrs.href) + '}{' + visible + '}';
      }
      const token = '\\OMIkeep{' + kept.size + '}{' + visible + '}';
      kept.set(token, child);
      text += token;
    }
  });
  return text;
}

export function projectLatex(doc: Node, annotations: readonly OmiAnnotation[] = []): Projection {
  const notes = new Map(annotations.filter(isPublicPublicationNote).map(note => [note.id, note.body]));
  const blocks: Block[] = [];
  let source = header;
  doc.forEach((node, pos) => {
    const kept = new Map<string, Node>();
    let body: string, locked = false;
    const visual = node.attrs.omiVisual;
    const level = levels[node.attrs.level - 1];
    if (node.type.name === 'paragraph') body = inline(node, kept, notes);
    else if (node.type.name === 'heading' && level) body = '\\' + level + '{' + inline(node, kept, notes) + '}';
    else if (node.type.name === 'omiVisualBlock' && visual?.kind === 'equation' && visual.notation === 'latex' &&
        !/^\s*% OMI:|\\end\{document\}/m.test(visual.source)) body = '\\[\n' + visual.source + '\n\\]';
    else if (node.type.name === 'codeBlock' && !node.attrs.omiHideFromPublication &&
        !/\\end\{verbatim\}|^% OMI(?::|-PACKAGE)/m.test(node.textContent)) {
      body = '\\begin{verbatim}\n' + node.textContent + '\n\\end{verbatim}';
    } else if (simpleList(node)) {
      const env = environments.get(node.type.name)!;
      const lines: string[] = [];
      node.forEach(child => {
        lines.push(env === 'quote' ? inline(child, kept, notes) : '\\item ' + inline(child.firstChild!, kept, notes));
      });
      locked = kept.size > 0;
      body = '\\begin{' + env + '}\n' + lines.join('\n') + '\n\\end{' + env + '}';
    } else if (node.type.name === 'omiVisualBlock' && (visual?.kind === 'table' || visual?.kind === 'chart') &&
        Array.isArray(visual.cells) && visual.cells[0]?.length && visual.cells[0].length <= 50 &&
        visual.cells.every((row: string[]) => row.length === visual.cells[0].length && row.every(v => typeof v === 'string'))) {
      const rows = visual.cells.map((row: string[]) => row.map(escapeLatexText).join(' & ') + ' \\\\');
      body = '\\begin{tabular}{' + 'l'.repeat(visual.cells[0].length) + '}\n' + rows.join('\n') + '\n\\end{tabular}';
      if (visual.caption) body += '\n\\par ' + escapeLatexText(visual.caption);
      locked = !!visual.sourceCodeBlockId;
    } else if (node.type.name === 'omiVisualBlock' && visual?.kind === 'image' && typeof visual.alt === 'string') {
      const file = 'omi-figure-' + (blocks.length + 1) + (visual.mediaType === 'image/jpeg' ? '.jpg' : '.png');
      body = '\\begin{figure}[htbp]\n\\centering\n\\IfFileExists{' + file + '}{\\includegraphics[width=\\linewidth]{' +
        file + '}}{\\fbox{' + escapeLatexText(visual.alt) + '}}\n\\caption{' + escapeLatexText(visual.caption ?? '') + '}\n\\end{figure}';
    } else {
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
        if (text.startsWith('\\emph{', offset) && schema.marks.italic && !marks.some(m => m.type.name === 'italic')) {
          const next = schema.mark('italic').addToSet(marks);
          if (next.length !== marks.length + 1) throw new LatexError(block);
          offset += 6;
          for (const node of parse(next)) result.push(node);
          continue;
        }
        const found = [...commands].find(([mark, name]) => schema.marks[mark] && text.startsWith('\\' + name + '{', offset));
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

const environments = new Map([['bulletList', 'itemize'], ['orderedList', 'enumerate'], ['blockquote', 'quote']]);
function simpleList(node: Node) {
  if (!environments.has(node.type.name)) return false;
  return node.content.content.every(child => node.type.name === 'blockquote'
    ? child.type.name === 'paragraph'
    : child.type.name === 'listItem' && child.childCount === 1 && child.firstChild?.type.name === 'paragraph');
}

function plain(text: string, block: number) {
  let result = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      const match = [...escapes].find(([key]) => text.startsWith(key, i));
      if (!match) throw new LatexError(block);
      result += match[1]; i += match[0].length - 1;
    } else if ('{}#$%&_~^\n\0'.includes(text[i]!)) throw new LatexError(block);
    else result += text[i];
  }
  return result;
}

function readStructure(source: string, schema: Schema, block: number, original?: Block) {
  const node = original?.node;
  const id = node?.attrs.omiBlockId || crypto.randomUUID();
  const attrs = node?.attrs ?? { omiBlockId: id, omiAnchorId: id };
  const lines = source.split('\n');
  const begin = lines.shift();
  const visual = node?.attrs.omiVisual;
  if (begin === '\\begin{verbatim}' && (!node || node.type.name === 'codeBlock') && lines.pop() === '\\end{verbatim}') {
    const code = lines.join('\n');
    if (code.includes('\\end{verbatim}') || code.includes('\0')) throw new LatexError(block);
    return schema.nodes.codeBlock!.createChecked(attrs, code.length ? schema.text(code) : [], node?.marks);
  }
  if (visual?.kind === 'image' && original) {
    const prefix = original.body.slice(0, original.body.indexOf('\n\\caption{')) + '\n\\caption{';
    const end = '}\n\\end{figure}';
    if (!source.startsWith(prefix) || !source.endsWith(end)) throw new LatexError(block);
    const caption = plain(source.slice(prefix.length, -end.length), block);
    return schema.nodes.omiVisualBlock!.createChecked({ ...attrs, omiVisual: { ...visual, caption } });
  }
  const columns = /^\\begin\{tabular\}\{([lrc]{1,50})\}$/.exec(begin ?? '')?.[1];
  if (columns && (!node || (visual?.kind === 'table' || visual?.kind === 'chart') &&
      columns === 'l'.repeat(visual.cells[0].length))) {
    const caption = visual?.caption ? lines.pop() : undefined;
    if (lines.pop() !== '\\end{tabular}' || !lines.length || (node && lines.length !== visual.cells.length) ||
        lines.length * columns.length > 10000 || (caption !== undefined && !caption.startsWith('\\par '))) throw new LatexError(block);
    const cells = lines.map((row, i) => {
      if (!row.endsWith(' \\\\')) throw new LatexError(block);
      const fields = row.slice(0, -3).split(' & ');
      if (fields.length !== columns.length) throw new LatexError(block);
      return fields.map((field, j) => {
        const value = visual?.cells[i][j];
        if (typeof value === 'string' && escapeLatexText(value) === field) return value;
        if (visual?.cellContent?.[i + ':' + j] || visual?.cellMerges?.length) throw new LatexError(block);
        return plain(field, block);
      });
    });
    return schema.nodes.omiVisualBlock!.createChecked({ ...attrs, omiBlockType: visual?.kind ?? 'table',
      omiVisual: { kind: 'table', ...visual, cells, ...(caption && { caption: plain(caption.slice(5), block) }) } });
  }
  const pair = [...environments].find(([, env]) => begin === '\\begin{' + env + '}');
  if (!pair || lines.pop() !== '\\end{' + pair[1] + '}' || !lines.length || lines.length > 10000 ||
      (node && (node.type.name !== pair[0] || node.childCount !== lines.length))) throw new LatexError(block);
  const items = lines.map((line, i) => {
    const item = node?.child(i);
    const quote = pair[1] === 'quote';
    const para = quote ? item : item?.firstChild;
    if (!quote && !line.startsWith('\\item ')) throw new LatexError(block);
    const content = parseInline(quote ? line : line.slice(6), schema, original?.kept ?? new Map(), block);
    const paragraph = schema.nodes.paragraph!.createChecked(para?.attrs, content);
    return quote ? paragraph : schema.nodes.listItem!.createChecked(item?.attrs, [paragraph]);
  });
  return schema.nodes[pair[0]]!.createChecked(attrs, items, node?.marks);
}

export function decodeLatex(source: string, schema: Schema, block: number, original?: Block): Node {
  const node = original?.node;
  if (original?.locked) throw new LatexError(block);
  if (source.startsWith('\\begin{')) return readStructure(source, schema, block, original);
  const id = node?.attrs.omiBlockId || crypto.randomUUID();
  const attrs = { omiBlockId: id, omiAnchorId: id };
  if (source.startsWith('\\[') && source.endsWith('\\]')) {
    if (node && (node.type.name !== 'omiVisualBlock' || node.attrs.omiVisual?.kind !== 'equation' ||
        node.attrs.omiVisual.notation !== 'latex')) throw new LatexError(block);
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
  if (source === base.source) return { changes: [], visual: false };
  const markers = [];
  for (const match of body.matchAll(/^% OMI:(\d+)\n/gm)) {
    if (markers.push(match) > base.blocks.length) throw new LatexError(0);
  }
  if (markers.length !== base.blocks.length || markers[0]?.index !== 0) throw new LatexError(0);
  const changes: Change[] = [];
  let count = base.blocks.length;
  for (const [i, block] of base.blocks.entries()) {
    const marker = markers[i]!;
    if (marker[1] !== String(i + 1)) throw new LatexError(i + 1);
    let end = markers[i + 1]?.index ?? body.length;
    const start = marker.index + marker[0].length;
    while (end > start && body[end - 1] === '\n') end--;
    const raw = body.slice(start, end);
    if (raw === block.body) continue;
    if (raw.startsWith(block.body + '\n\n') && block.body.startsWith('\\begin{')) {
      const parts = splitBody(raw.slice(block.body.length));
      count += parts.length;
      if (count > 10000) throw new LatexError(i + 1);
      const nodes = [block.node, ...parts.map(part => decodeLatex(part, base.doc.type.schema, i + 1))];
      changes.push({ pos: block.pos, original: block.node, nodes });
      continue;
    }
    if (block.body.startsWith('\\begin{') && raw.startsWith('\\begin{')) {
      const replacement = decodeLatex(raw, base.doc.type.schema, i + 1, block);
      if (!replacement.eq(block.node)) changes.push({ pos: block.pos, original: block.node, nodes: [replacement] });
      continue;
    }
    const parts = raw.split(/\n[ \t]*\n+/);
    count += parts.length - 1;
    if (count > 10000) throw new LatexError(i + 1);
    const first = parts.shift()!;
    const nodes = [first === block.body ? block.node : decodeLatex(first, base.doc.type.schema, i + 1, block)];
    for (const part of parts) if (part.trim()) nodes.push(decodeLatex(part.trim(), base.doc.type.schema, i + 1));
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
    const original = change.original;
    if (original) tr.replaceWith(change.pos, change.pos + original.nodeSize, change.nodes);
    else tr.insert(change.pos, change.nodes);
  }
  tr.doc.check();
  return tr;
}
