import { group } from './latexMacros';
import { isFootnoteNumber, nestedFootnote, maxFootnoteLevels } from '../model/footnoteNumbering';
import type { NoteJsonNode } from '../model/noteRichText';
import { maxBody, maxNotes, relativeMark, stepNotes } from '../services/latexFootnotes';
import type { OmiAnnotation } from '../types/omi';

export const newNoteBatch = () => ({ notes: [] as OmiAnnotation[], count: 0, automatic: 0 });
export type NoteBatch = ReturnType<typeof newNoteBatch>;

// Reuse the manuscript's inline parser for text between children. A command
// inside a mark or a malformed child rejects the whole paragraph.
export function readFootnote(source: string, from: number, batch: NoteBatch, runs: (value: string) => NoteJsonNode[]) {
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
    if (!value.trim() || value.length > maxBody || /\n\s*\n/.test(value)) throw Error('body');
    const content: NoteJsonNode[] = [];
    let cursor = 0;
    function append(until: number) {
      if (cursor < until) for (const run of runs(value.slice(cursor, until))) content.push(run);
    }
    const token = /\\footnote(?![\p{L}@])|\\./gu;
    let next;
    while ((next = token.exec(value))) {
      if (next[0] !== '\\footnote') continue;
      append(next.index);
      const child = read(value, next.index, level + 1);
      content.push({ type: nestedFootnote, attrs: { number: child.number ?? null }, content: child.content });
      token.lastIndex = cursor = child.to;
    }
    append(value.length);
    if (!content.length) throw Error('empty note');
    return { number, label, content, to };
  }
  return read(source, from, 1);
}

// Invert only the adjacent, ordered pairs emitted by the publication writer.
// Never evaluate counter expressions or guess which distant text a mark owns.
function readDeferred(text: string, root: { value: string; to: number }) {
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
