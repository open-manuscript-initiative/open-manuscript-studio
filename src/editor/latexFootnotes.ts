import { crossMembers } from '../model/crossReferences';
import { crossIndex, readCrossReference, referencePattern, type CrossIndex } from '../model/latexCrossReferences';
import type { CitationClusterCreation } from '../model/citationClusters';
import type { NoteBibliography } from '../model/latexNoteBibliography';
import { displayMath, inlineMath, latexCitation, noteMath, readLatexCitation } from '../model/latexNoteContent';
import { group } from './latexMacros';
import { isFootnoteNumber, nestedFootnote, maxFootnoteLevels } from '../model/footnoteNumbering';
import type { NoteJsonNode } from '../model/noteRichText';
import { maxBody, maxNotes, relativeMark, stepNotes } from '../services/latexFootnotes';
import type { OmiAnnotation, OmiCitation, OmiCrossReference } from '../types/omi';

export const newNoteBatch = (library?: NoteBibliography, index: CrossIndex = crossIndex()) => ({
  links: { ...index, occurrences: new Map<string, OmiCrossReference>() }, crossReferences: [] as OmiCrossReference[],
  groups: [] as CitationClusterCreation[], bibliography: library && { ...library, occurrences: new Map<string, OmiCitation>() },
  notes: [] as OmiAnnotation[], count: 0, automatic: 0 });
export type NoteBatch = ReturnType<typeof newNoteBatch>;

// Reuse the manuscript's inline parser for text between children. A command
// inside a mark or a malformed child rejects the whole paragraph.
export function readLink(text: string, from: number, block: string, batch: NoteBatch, prior?: Record<string, unknown>) {
  const found = readCrossReference(text, from, block, batch.links);
  if (!found) return;
  if (batch.crossReferences.length + found.items.length > 2000) throw Error('reference limit');
  if (prior) {
    const members = crossMembers(prior);
    if (!members.length) throw Error('missing reference');
    for (const [i, item] of found.items.entries()) {
      if (!members[i]) continue;
      const attrs = i ? found.attrs.omiLatexMembers![i - 1]! : found.attrs;
      attrs.anchorId = item.anchorId = members[i]!.anchorId;
      attrs.crossReferenceId = item.id = members[i]!.crossReferenceId;
    }
  }
  batch.crossReferences.push(...found.items);
  for (const item of found.items) batch.links.occurrences.set(item.id, item);
  return found;
}

export function readFootnote(source: string, from: number, batch: NoteBatch, block: string, runs: (value: string) => NoteJsonNode[]) {
  let index = 0;
  function read(text: string, offset: number, level: number) {
    if (level > maxFootnoteLevels || ++batch.count > maxNotes) throw Error('note limit');
    const start = /\\footnote\s*(?:\[\s*([0-9]{1,10})\s*\])?/y;
    start.lastIndex = offset;
    const match = start.exec(text);
    if (!match) throw Error('note');
    const number = match[1] === undefined ? undefined : Number(match[1]);
    if (number !== undefined && !isFootnoteNumber(number)) throw Error('number');
    const label = number ?? ++batch.automatic;
    const argument = group(text, start.lastIndex);
    const { value, to } = level === 1 && argument.value.includes('\\footnotemark[')
      ? readDeferred(text, argument) : argument;
    if (!value.trim() || value.length > maxBody) throw Error('body');
    const paragraphs: NoteJsonNode[] = [];
    let content: NoteJsonNode[] = [];
    let cursor = 0;
    function append(until: number) {
      if (cursor < until) for (const run of runs(value.slice(cursor, until))) content.push(run);
    }
    function paragraph() {
      if (!content.length || content.at(-1)?.type === 'hardBreak') throw Error('empty paragraph');
      if (level > 1) content.push({ type: 'hardBreak' });
      else {
        paragraphs.push({ type: 'paragraph', content });
        content = [];
      }
    }
    const token = /\\(?:footnote|par|ref|eqref|autoref|nameref|[cC]ref|citep?|citet|textcite|parencite|autocite)(?![\p{L}@])|\\[([]|\${1,2}|\n[ \t]*\n+|\\./gu;
    let next;
    while ((next = token.exec(value))) {
      const command = next[0];
      if (command.length === 2 && command[0] === '\\' && !['\\(', '\\['].includes(command)) continue;
      append(next.index);
      if (command === '\\footnote') {
        const child = read(value, next.index, level + 1);
        content.push({ type: nestedFootnote, attrs: { number: child.number ?? null }, content: child.content });
        token.lastIndex = child.to;
      } else if (command === '\\par' || command[0] === '\n') {
        paragraph();
        while (/\s/.test(value[token.lastIndex] ?? '')) token.lastIndex++;
      } else {
        if (index >= 256) throw Error('inline limit');
        if (command === '\\(' || command === '\\[' || command[0] === '$') {
          const display = command === '\\[' || command === '$$';
          const end = command === '\\(' ? '\\)' : command === '\\[' ? '\\]' : command;
          const stop = value.indexOf(end, token.lastIndex);
          if (stop < 0) throw Error('math');
          const math = value.slice(token.lastIndex, stop).replace(/\n/g, ' ');
          if (!noteMath(math, display)) throw Error('math');
          content.push({ type: 'text', text: math, marks: [{ type: display ? displayMath : inlineMath, attrs: { index: index++ } }] });
          token.lastIndex = stop + end.length;
        } else if (referencePattern.test(command)) {
          const found = readLink(value, next.index, block, batch);
          if (!found) throw Error('reference');
          index++;
          content.push({ type: 'omiCrossReference', attrs: found.attrs });
          token.lastIndex = found.to;
        } else {
          const citation = readLatexCitation(value, next.index);
          if (!citation) throw Error('citation');
          content.push({ type: 'text', text: citation.text, marks: [{ type: latexCitation, attrs: { index: index++ } }] });
          token.lastIndex = citation.to;
        }
      }
      cursor = token.lastIndex;
    }
    append(value.length);
    if (!content.length || content.at(-1)?.type === 'hardBreak') throw Error('empty note');
    if (level === 1) paragraph();
    return { number, label, content, paragraphs, to };
  }
  return read(source, from, 1);
}

// Invert only the adjacent, ordered pairs emitted by the publication writer.
// Never evaluate counter expressions or guess which distant text a mark owns.
export function readDeferred(text: string, root: { value: string; to: number }) {
  let to = root.to, automatic = 0, count = 1;
  function expand(value: string, level: number): string {
    if (level > maxFootnoteLevels || value.length > maxBody * 4) throw Error('note limit');
    const token = /\\footnotemark\[|\\./g;
    let out = '', cursor = 0, match;
    while ((match = token.exec(value))) {
      if (match[0] !== '\\footnotemark[') continue;
      const mark = group(value, token.lastIndex - 1, '[');
      const number = /^\d{1,10}$/.test(mark.value);
      if (++count > maxNotes || (!number && mark.value !== relativeMark(++automatic))) throw Error('mark');
      const prefix = '\\footnotetext[' + mark.value + ']{';
      if (!text.startsWith(prefix, to)) throw Error('missing text');
      const child = group(text, to + prefix.length - 1);
      to = child.to;
      out += value.slice(cursor, match.index) + '\\footnote' + (number ? '[' + mark.value + ']' : '') +
        '{' + expand(child.value, level + 1) + '}';
      if (out.length > maxBody) throw Error('body limit');
      token.lastIndex = cursor = mark.to;
    }
    return out + value.slice(cursor);
  }
  const value = expand(root.value, 1);
  const step = stepNotes(automatic);
  if (!text.startsWith(step, to)) throw Error('counter');
  return { value, to: to + step.length };
}
