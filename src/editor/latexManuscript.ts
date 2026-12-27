import { visualWriter } from '../services/latexVisualLinks';
import type { VisualLink } from '../model/crossReferences';
import { crossReferenceSource, referencePattern, type CrossData, type CrossIndex, type ImportedLinks } from '../model/latexCrossReferences';
import { destination, documentLinks, labelledBody, editableBody } from './latexLabels';
import { bodyCitationSource, readBodyCitation } from '../model/latexCitations';
import type { ImportedReferences } from './insertedReferences';
import { linkNoteCitations, type NoteBibliography } from '../model/latexNoteBibliography';
import { privateLatexSource } from '../../scripts/code-tools/privateArchive.mjs';
import { Fragment, type Mark, type Node, type Schema } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import type { EditorState } from '@tiptap/pm/state';
import type { OmiAnnotation } from '../types/omi';
import { createNoteAnnotation } from '../model/notes';
import { noteBodyPlainText } from '../model/noteRichText';
import { fallbackFootnote, writeFootnote } from '../services/latexFootnotes';
import { notePairs } from './latexNotePairs';
import { newNoteBatch, readLink, readFootnote, type NoteBatch } from './latexFootnotes';
import { isPublicPublicationNote } from '../model/publicationAnnotations';
import { escapeLatexText, escapeLatexUrl, latexTextCommands as commands, latexCitationPreview, latexStrikeSupport } from '../services/latexEscaping';
import { renderLatexMath } from '../model/equationRendering';

const header = String.raw`\documentclass[11pt,a4paper]{article}
\usepackage{amsmath,amssymb,graphicx}
${latexStrikeSupport}
${latexCitationPreview}
\usepackage{hyperref}
\IfFileExists{cleveref.sty}{\usepackage{cleveref}}{}
\usepackage{iftex}
\ifPDFTeX\usepackage[T1]{fontenc}\usepackage{lmodern}\fi
\newcommand{\OMIkeep}[2]{#2}
\begin{document}
`;
const footer = '\n\\end{document}';
const levels = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'];
const escapes = new Map([...'\\#$%&_{}~^'].map(c => [escapeLatexText(c), c]));
const limit = 2 * 1024 * 1024;
type Block = { label?: { key: string; kind: string }; node: Node; pos: number; body: string; external?: string; compiled?: string; locked: boolean; kept: Map<string, Node> };
export type Projection = { links: CrossIndex; crossData: CrossData; doc: Node; source: string; blocks: Block[]; bibliography?: NoteBibliography; notes: Map<string, OmiAnnotation> };
export type Change = { pos: number; original?: Node; nodes: Node[] };
export type Plan = { links?: ImportedLinks; changes: Change[]; visual: boolean; notes?: OmiAnnotation[]; references?: ImportedReferences };
export class LatexError extends Error {
  block: number;
  constructor(block: number) { super('Unsupported or protected LaTeX'); this.block = block; }
}

function simpleText(child: Node) {
  return child.isText && child.marks.every(mark => commands.has(mark.type.name) && Object.values(mark.attrs).every(value => value == null));
}

function isNoteText(child: Node) {
  return simpleText(child) && !/[\r\n\0]/.test(child.text!);
}

function markedText(child: Node) {
  let value = escapeLatexText(child.text!);
  for (const mark of child.marks) value = '\\' + commands.get(mark.type.name) + '{' + value + '}';
  return value;
}

function inline(node: Node, kept: Map<string, Node>, notes: Map<string, OmiAnnotation>, external?: { original: string; linked: string }[], bibliography?: NoteBibliography, links?: CrossIndex) {
  let text = '';
  node.forEach(child => {
    const start = text.length;
    if (child.isText && child.marks.length === 1 && child.marks[0]!.type.name === 'omiInlineMath' &&
        !/[\r\n]|\\[()]|\\(?:begin|end)\{document\}/.test(child.text!) && !renderLatexMath(child.text!).error) {
      text += '\\(' + child.text + '\\)';
    } else if (simpleText(child)) {
      text += markedText(child);
    } else {
      // Preserve the actual inline node and its attributes, including linked
      // citations, review anchors and marks outside the reversible vocabulary.
      let visible = escapeLatexText(child.textContent);
      const note = child.type.name === 'omiNote' && notes.get(child.attrs.noteId);
      const link = child.marks.find(m => m.type.name === 'omiLink');
      if (note && note.body) {
        const value = writeFootnote(note, bibliography, links);
        visible = value?.linked ?? fallbackFootnote(note);
        if (value !== undefined && note.targetBlockId === node.attrs.omiBlockId && note.anchorId && note.anchorId === child.attrs.anchorId &&
            child.attrs.noteType === 'footnote' && !child.marks.length) external?.push(value);
      } else if (child.type.name === 'omiCitation' && !child.marks.length) {
        const source = bodyCitationSource(child.attrs, node.attrs.omiBlockId, bibliography);
        visible = source ?? escapeLatexText(String(child.attrs.label ?? ''));
        if (source) external?.push({ original: source, linked: source });
      } else if (child.type.name === 'omiCrossReference' && !child.marks.length && links) {
        const source = crossReferenceSource(child.attrs, node.attrs.omiBlockId, links);
        visible = source ?? escapeLatexText(String(child.attrs.label ?? ''));
        if (source) external?.push({ original: crossReferenceSource(child.attrs, node.attrs.omiBlockId, links, true)!, linked: source });
      } else if (['omiCitation', 'omiCrossReference'].includes(child.type.name)) visible = escapeLatexText(String(child.attrs.label ?? ''));
      else if (child.type.name === 'hardBreak') visible = child.attrs.omiBreakType === 'page' ? '\\newpage{}' : '\\newline{}';
      else if (link && /^https?:\/\/[^\s{}\\%#]+$/i.test(link.attrs.href)) {
        visible = '\\href{' + escapeLatexUrl(link.attrs.href) + '}{' + visible + '}';
      }
      const token = '\\OMIkeep{' + kept.size + '}{' + visible + '}';
      kept.set(token, child);
      text += token;
      return;
    }
    external?.push({ original: text.slice(start), linked: text.slice(start) });
  });
  return text;
}

export function projectLatex(doc: Node, annotations: readonly OmiAnnotation[] = [], bibliography?: NoteBibliography,
  crossData: CrossData = {}, parsing?: CrossIndex): Projection {
  const links = parsing ?? documentLinks(doc, crossData);
  const notes = new Map(annotations.filter(isPublicPublicationNote).map(note => [note.id, note]));
  const blocks: Block[] = [];
  let source = header;
  doc.forEach((node, pos) => {
    const kept = new Map<string, Node>();
    let body: string, locked = false;
    const visual = node.attrs.omiVisual;
    const writer = visualWriter(visual?.latexLinks, node.attrs.omiBlockId, links);
    const level = levels[node.attrs.level - 1];
    let external: string | undefined, compiled: string | undefined;
    if (node.type.name === 'paragraph') {
      const parts: { original: string; linked: string }[] = [];
      body = inline(node, kept, notes, parts, bibliography, links);
      // A single unsupported or private anchor blocks external writeback.
      if (kept.size && parts.length === node.childCount) {
        external = parts.map(part => part.original).join('');
        compiled = parts.map(part => part.linked).join('');
      }
    } else if (node.type.name === 'heading' && level) body = '\\' + level + '{' + inline(node, kept, notes) + '}';
    else if (node.type.name === 'omiVisualBlock' && visual?.kind === 'equation' && visual.notation === 'latex' &&
        !/^\s*% OMI:|\\end\{document\}/m.test(visual.source)) body = '\\[\n' + visual.source + '\n\\]';
    else if (node.type.name === 'codeBlock' && !node.attrs.omiHideFromPublication && !privateLatexSource('', node.textContent) &&
        !/\\end\{verbatim\}|^% OMI(?::|-PACKAGE)/m.test(node.textContent)) {
      body = '\\begin{verbatim}\n' + node.textContent + '\n\\end{verbatim}';
    } else if (environments.has(node.type.name)) {
      const content = nestedSource(node, kept, notes);
      locked = !content || kept.size > 0;
      body = content ?? '% OMI ' + node.type.name + ' [preserved]';
    } else if (node.type.name === 'omiVisualBlock' && (visual?.kind === 'table' || visual?.kind === 'chart') &&
        Array.isArray(visual.cells) && visual.cells[0]?.length && visual.cells[0].length <= 50 &&
        visual.cells.every((row: string[]) => row.length === visual.cells[0].length && row.every(v => typeof v === 'string'))) {
      const rows = visual.cells.map((row: string[], i: number) => row.map((v, j) => writer.write(v, i + ':' + j)).join(' & ') + ' \\\\');
      body = '\\begin{tabular}{' + 'l'.repeat(visual.cells[0].length) + '}\n' + rows.join('\n') + '\n\\end{tabular}';
      if (visual.caption) body += '\n\\par ' + writer.write(visual.caption, 'caption');
      locked = !!visual.sourceCodeBlockId;
    } else if (node.type.name === 'omiVisualBlock' && visual?.kind === 'image' && typeof visual.alt === 'string') {
      const ext = visual.mediaType === 'image/svg+xml' ? '.pdf' : visual.mediaType === 'image/jpeg' ? '.jpg' : '.png';
      const file = 'omi-figure-' + (blocks.length + 1) + ext;
      body = '\\begin{figure}[htbp]\n\\centering\n\\IfFileExists{' + file + '}{\\includegraphics[width=\\linewidth]{' +
        file + '}}{\\fbox{' + escapeLatexText(visual.alt) + '}}\n\\caption{' + writer.write(visual.caption ?? '', 'caption') + '}\n\\end{figure}';
    } else {
      locked = true;
      body = '% OMI ' + node.type.name + ' ' + (visual?.kind ?? '') + ' [preserved]';
    }
    // Keep stored originals reachable even if a visual anchor was removed.
    if (!writer.complete()) locked = true;
    const target = !locked && !parsing && destination(node);
    const key = target && links.keys.get(target.id);
    const label = key && target ? { key, kind: target.kind } : undefined;
    blocks.push({ node, pos, body, external, compiled, locked, kept, label });
    if (label) body = labelledBody(body, label.kind, label.key);
    source += '% OMI:' + blocks.length + '\n' + body + '\n\n';
    if (source.length > limit || blocks.length > 10000) throw new LatexError(blocks.length);
  });
  return { doc, source: source + footer, blocks, notes, bibliography, links, crossData };
}

// Parse a small reversible grammar. Never interpret TeX as HTML or run
// expansion while converting it to manuscript content.
function parseInline(text: string, schema: Schema, kept: Map<string, Node>, block: number,
  pending?: { batch: NoteBatch; blockId: string }) {
  const tokens = [...kept.entries()];
  let offset = 0, used = 0, mathIndex = 0;
  function parse(marks: readonly Mark[]): Node[] {
    const result: Node[] = [];
    let plain = '';
    function flush() {
      if (plain) result.push(schema.text(plain, marks));
      plain = '';
    }
    while (offset < text.length) {
      const c = text[offset]!;
      if (c === '$' || text.startsWith('\\(', offset)) {
        if (marks.length || !schema.marks.omiInlineMath || mathIndex >= 256) throw new LatexError(block);
        const delimiter = c === '$' ? '$' : '\\)';
        offset += delimiter.length;
        const start = offset;
        while (offset < text.length && !text.startsWith(delimiter, offset)) offset += text[offset] === '\\' ? 2 : 1;
        const math = text.slice(start, offset);
        if (offset >= text.length || /[\r\n]|\\[()]/.test(math) || renderLatexMath(math).error) throw new LatexError(block);
        flush();
        result.push(schema.text(math, [schema.mark('omiInlineMath', { index: mathIndex++ })]));
        offset += delimiter.length;
        continue;
      }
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
        if (pending && !marks.length && schema.nodes.omiCrossReference) {
          const { batch, blockId } = pending;
          try {
            // Keep the protected slot and its identity in the linked
            // source, but allow a replacement command and destination.
            const wrapper = '\\OMIkeep{' + used + '}{';
            const replacing = token?.[1].type.name === 'omiCrossReference' && text.startsWith(wrapper, offset);
            const found = readLink(text, offset + (replacing ? wrapper.length : 0), blockId, batch, replacing ? token[1].attrs : undefined);
            if (found) {
              if (replacing) {
                if (text[found.to] !== '}') throw Error('reference slot');
                found.to++;
                used++;
              }
              const anchor = schema.nodes.omiCrossReference.createChecked(found.attrs);
              if (anchor.attrs.crossReferenceId !== found.items[0]!.id || anchor.attrs.anchorId !== found.items[0]!.anchorId ||
                  (found.items.length > 1 && !anchor.attrs.omiLatexMembers)) throw Error('anchor');
              result.push(anchor);
              offset = found.to;
              continue;
            }
          } catch { throw new LatexError(block); }
        }
        if (pending?.batch.bibliography && !marks.length && schema.nodes.omiCitation) {
          const { batch, blockId } = pending;
          try {
            const found = readBodyCitation(text, offset, blockId, pending.batch.bibliography);
            if (found) {
              if (batch.bibliography!.occurrences.size + found.group.citations.length > 2000) throw Error('citation limit');
              const anchor = schema.nodes.omiCitation.createChecked(found.attrs);
              if (anchor.attrs.anchorId !== found.attrs.anchorId || anchor.attrs.citationId !== found.attrs.citationId) throw Error('anchor');
              batch.groups.push(found.group);
              for (const citation of found.group.citations) batch.bibliography!.occurrences.set(citation.id, citation);
              result.push(anchor);
              offset = found.to;
              continue;
            }
          } catch { throw new LatexError(block); }
        }
        if (pending && !marks.length && schema.nodes.omiNote && text.startsWith('\\footnote', offset)) {
          let arg;
          try {
            arg = readFootnote(text, offset, pending.batch, pending.blockId, value => {
              const fragment = parseInline(value, schema, new Map(), block);
              if (!fragment.content.every(isNoteText)) throw new LatexError(block);
              return fragment.content.map(run => run.toJSON());
            });
          } catch { throw new LatexError(block); }
          const rich = { type: 'doc', content: arg.paragraphs };
          const body = noteBodyPlainText(rich);
          if (!body) throw new LatexError(block);
          const id = 'note-' + crypto.randomUUID(), anchorId = 'note-anchor-' + crypto.randomUUID();
          const note = createNoteAnnotation({ id, anchorId, body, targetBlockId: pending.blockId });
          if (arg.number !== undefined) note.noteExplicitNumber = arg.number;
          note.bodyContent = JSON.stringify(rich);
          pending.batch.notes.push(note);
          const anchor = schema.nodes.omiNote.createChecked({ noteId: id, anchorId, noteType: 'footnote', label: String(arg.label) });
          if (anchor.attrs.noteId !== id || anchor.attrs.anchorId !== anchorId) throw new LatexError(block);
          result.push(anchor);
          offset = arg.to;
          continue;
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

// Lists and quotations are native block trees. Preserve identifiers, styles
// and list attributes by matching the original shape when editing a projection.
const environments = new Map([['bulletList', 'itemize'], ['orderedList', 'enumerate'], ['blockquote', 'quote']]);
function nestedSource(node: Node, kept: Map<string, Node>, notes: Map<string, OmiAnnotation>, depth = 0): string | undefined {
  const name = environments.get(node.type.name);
  if (!name || depth > 16) return;
  const lines = ['\\begin{' + name + '}'];
  function children(parent: Node, item: boolean) {
    for (const [i, child] of parent.content.content.entries()) {
      if (child.type.name === 'paragraph') {
        const prefix = item && !i ? '\\item ' : i ? '\\par ' : '';
        lines.push(prefix + inline(child, kept, notes));
      } else {
        const nested = nestedSource(child, kept, notes, depth + 1);
        if (!nested) return false;
        lines.push(nested);
      }
    }
    return true;
  }
  if (name === 'quote') {
    if (!children(node, false)) return;
  } else {
    for (const item of node.content.content) if (item.type.name !== 'listItem' || !children(item, true)) return;
  }
  lines.push('\\end{' + name + '}');
  return lines.join('\n');
}

function readNested(source: string, schema: Schema, block: number, attrs: Node['attrs'], original?: Node) {
  type Part = { name: string; children: (Part | string)[] };
  const root: Part = { name: '', children: [] };
  const stack = [root];
  let at = 0, count = 0;
  const fail = (): never => { throw new LatexError(block); };
  function add(text: string) {
    if (!text.trim()) return;
    if (stack.length < 2) fail();
    stack.at(-1)!.children.push(text.trim().split('\n').map(line => line.trim()).join(' '));
  }
  for (const match of source.matchAll(/\\(begin|end)\{(itemize|enumerate|quote)\}|\\(item|par)\b|\n[ \t]*\n+|\\./g)) {
    if (!match[1] && !match[3] && match[0][0] === '\\') continue;
    add(source.slice(at, match.index));
    at = match.index + match[0].length;
    if (++count > 30000 || stack.length > 34) fail();
    if (match[1] === 'begin') {
      const part: Part = { name: match[2]!, children: [] };
      stack.at(-1)!.children.push(part);
      stack.push(part);
    } else if (match[1] === 'end' || match[3] === 'item') {
      if (stack.at(-1)!.name === 'item') stack.pop();
      if (match[1] === 'end') {
        if (stack.pop()?.name !== match[2]) fail();
      } else {
        if (!['itemize', 'enumerate'].includes(stack.at(-1)!.name)) fail();
        const item: Part = { name: 'item', children: [] };
        stack.at(-1)!.children.push(item);
        stack.push(item);
      }
    }
  }
  const main = root.children[0];
  if (stack.length !== 1 || root.children.length !== 1 || !main || typeof main === 'string' || source.slice(at).trim()) return fail();
  function build(part: Part | string, old?: Node): Node {
    const type = typeof part === 'string' ? 'paragraph' : part.name === 'item' ? 'listItem'
      : [...environments].find(([, env]) => env === part.name)?.[0];
    if (!type || !schema.nodes[type] || (old && old.type.name !== type)) return fail();
    if (typeof part !== 'string' && old && old.childCount !== part.children.length) return fail();
    const content = typeof part === 'string' ? parseInline(part, schema, new Map(), block)
      : part.children.map((child, i) => build(child, old?.child(i)));
    return schema.nodes[type]!.createChecked(part === main ? attrs : old?.attrs, content, old?.marks);
  }
  return build(main, original);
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

export function visualReader(id: string, block: number, batch?: NoteBatch, previous?: VisualLink[]) {
  const slots: VisualLink[] = [];
  function read(text: string, field: string) {
    const prior = previous?.filter(slot => slot.field === field) ?? [];
    if (!referencePattern.test(text) && !prior.length) return plain(text, block);
    const tokens = /\\(?:ref|eqref|autoref|nameref|[cC]ref)\b|\\./g;
    let token, at = 0, result = '', count = 0;
    while ((token = tokens.exec(text))) {
      if (token[0].length === 2) continue;
      const link = batch && readLink(text, token.index, id, batch, prior[count++]?.attrs);
      if (!link) throw new LatexError(block);
      result += plain(text.slice(at, token.index), block);
      const label = '[' + link.attrs.label + ']';
      slots.push({ field, from: result.length, text: label, attrs: link.attrs });
      result += label;
      tokens.lastIndex = at = link.to;
    }
    if (count < prior.length) throw new LatexError(block);
    return result + plain(text.slice(at), block);
  }
  return { read, metadata: () => slots.length ? { latexLinks: slots } : {} };
}

function readStructure(source: string, schema: Schema, block: number, original?: Block, batch?: NoteBatch) {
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
  const reader = visualReader(id, block, batch, visual?.latexLinks);
  if (visual?.kind === 'image' && original) {
    const prefix = original.body.slice(0, original.body.indexOf('\n\\caption{')) + '\n\\caption{';
    const end = '}\n\\end{figure}';
    if (!source.startsWith(prefix) || !source.endsWith(end)) throw new LatexError(block);
    const caption = reader.read(source.slice(prefix.length, -end.length), 'caption');
    return schema.nodes.omiVisualBlock!.createChecked({ ...attrs, omiVisual: { ...visual, caption, ...reader.metadata() } });
  }
  const columns = /^\\begin\{tabular\}\{([lrc]{1,50})\}$/.exec(begin ?? '')?.[1];
  if (columns && (!node || (visual?.kind === 'table' || visual?.kind === 'chart') &&
      columns === 'l'.repeat(visual.cells[0].length))) {
    const caption = visual?.caption || (!node && lines.at(-1)?.startsWith('\\par ')) ? lines.pop() : undefined;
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
        return reader.read(field, i + ':' + j);
      });
    });
    return schema.nodes.omiVisualBlock!.createChecked({ ...attrs, omiBlockType: visual?.kind ?? 'table',
      omiVisual: { kind: 'table', ...visual, cells, ...(caption && { caption: reader.read(caption.slice(5), 'caption') }), ...reader.metadata() } });
  }
  return readNested(source, schema, block, attrs, node);
}

export function decodeLatex(source: string, schema: Schema, block: number, original?: Block, batch?: NoteBatch): Node {
  const node = original?.node;
  if (original?.locked) throw new LatexError(block);
  if (source.startsWith('\\begin{')) return readStructure(source, schema, block, original, batch);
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
  const content = parseInline(head?.[2] ?? source, schema, original?.kept ?? new Map(), block,
    !head && batch ? { batch, blockId: id } : undefined);
  const level = head ? levels.indexOf(head[1]!) + 1 : undefined;
  const section = head ? node?.attrs.omiSectionId ?? crypto.randomUUID() : null;
  // The continuous editor projects unnumbered sections with an empty string.
  // Match it on import so its first checkpoint won't invalidate a fresh draft.
  return schema.nodes[type]!.createChecked({ ...(node?.attrs ?? { ...attrs, omiBlockType: type }),
    ...(head && !node && { omiSectionNumber: '' }),
    ...(head && { level, omiSectionId: section, omiAnchorId: section }) }, content, node?.marks);
}

// A blank line inside an argument belongs to the note, including inside
// the second argument of a protected \OMIkeep in a linked manuscript.
function paragraphRanges(source: string) {
  const ranges = [];
  let from = 0, depth = 0;
  for (const match of source.matchAll(/\\.|[{}]|\n[ \t]*\n+/g)) {
    if (match[0] === '{') depth++;
    else if (match[0] === '}') depth--;
    else if (match[0][0] === '\n' && !depth) {
      ranges.push({ from, to: match.index });
      from = match.index + match[0].length;
    }
  }
  ranges.push({ from, to: source.length });
  return ranges;
}

function splitBody(source: string) {
  return paragraphRanges(source).map(({ from, to }) => source.slice(from, to).trim()).filter(Boolean);
}

export function planLatex(base: Projection, source: string): Plan {
  if (source.length > limit + footer.length || !source.startsWith(header) || !source.endsWith(footer)) throw new LatexError(0);
  const body = source.slice(header.length, -footer.length);
  if (source === base.source) return { changes: [], visual: false };
  const markers: RegExpExecArray[] = [];
  for (const match of body.matchAll(/^% OMI:(\d+)\n/gm)) {
    if (markers.push(match) > base.blocks.length) throw new LatexError(0);
  }
  if (markers.length !== base.blocks.length || markers[0]?.index !== 0) throw new LatexError(0);
  const regions = markers.map((marker, i) => {
    const from = marker.index + marker[0].length;
    let to = markers[i + 1]?.index ?? body.length;
    while (to > from && body[to - 1] === '\n') to--;
    return { from, to };
  });
  const paired = notePairs(body, regions);
  const changes: Change[] = [];
  const batch = newNoteBatch(base.bibliography, base.links);
  let count = base.blocks.length;
  for (const [i, block] of base.blocks.entries()) {
    const marker = markers[i]!;
    if (marker[1] !== String(i + 1)) throw new LatexError(i + 1);
    const { from, to } = regions[i]!;
    let raw = paired.get(from)?.raw.trim() ?? body.slice(from, to);
    if (block.label) {
      try { raw = editableBody(raw, block.label.kind, block.label.key, !!block.node.attrs.omiVisual?.caption); }
      catch { throw new LatexError(i + 1); }
    }
    if (raw === block.body) continue;
    if (raw.startsWith(block.body + '\n\n') && block.body.startsWith('\\begin{')) {
      const parts = splitBody(raw.slice(block.body.length));
      count += parts.length;
      if (count > 10000) throw new LatexError(i + 1);
      const nodes = [block.node, ...parts.map(part => decodeLatex(part, base.doc.type.schema, i + 1, undefined, batch))];
      changes.push({ pos: block.pos, original: block.node, nodes });
      continue;
    }
    if (block.body.startsWith('\\begin{') && raw.startsWith('\\begin{')) {
      const replacement = decodeLatex(raw, base.doc.type.schema, i + 1, block, batch);
      if (!replacement.eq(block.node)) changes.push({ pos: block.pos, original: block.node, nodes: [replacement] });
      continue;
    }
    const parts = paragraphRanges(raw).map(range => raw.slice(range.from, range.to));
    count += parts.length - 1;
    if (count > 10000) throw new LatexError(i + 1);
    const first = parts.shift()!;
    const nodes = [first === block.body ? block.node : decodeLatex(first, base.doc.type.schema, i + 1, block, batch)];
    for (const part of parts) if (part.trim()) nodes.push(decodeLatex(part.trim(), base.doc.type.schema, i + 1, undefined, batch));
    if (nodes.length > 1 || !nodes[0]!.eq(block.node)) changes.push({ pos: block.pos, original: block.node, nodes });
  }
  linkNoteCitations(batch.notes, base.bibliography);
  return { changes, notes: batch.notes,
    ...(batch.crossReferences.length && { links: { crossReferences: batch.crossReferences, namedAnchors: [] } }),
    ...(batch.groups.length && { references: { groups: batch.groups, records: [] } }), visual: changes.some(change => change.nodes.some(n => n.type.name === 'omiVisualBlock')) };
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
  if (plan.links) tr.setMeta('omiInsertedCrossReferences', plan.links);
  if (plan.references) tr.setMeta('omiInsertedReferences', plan.references);
  if (plan.notes?.length) tr.setMeta('omiInsertedNotes', plan.notes);
  return tr;
}
