import type { OmiAnnotation } from '../types/omi';
import { latexCitation } from './latexNoteContent';
import { countMatchesInText, findTextMatchRanges, replaceInText, replaceMatchInText, type ManuscriptSearchOptions } from './manuscriptSearch';
import { noteBodyPlainText, parseNoteBodyContent, type NoteJsonNode } from './noteRichText';

interface NoteSearchResult {
  count: number;
  update?: { body: string; rich?: { bodyContent: string } };
}

/** Count and edit the same visible text runs. Citation labels, identifiers and
 * markup are never replacement targets. The parsed tree is a detached copy. */
export function searchNoteText(
  note: OmiAnnotation,
  query: string,
  options: ManuscriptSearchOptions,
  edit?: { replacement: string; occurrenceIndex?: number },
): NoteSearchResult {
  if (!query) return { count: 0 };
  if (!note.bodyContent?.trim()) {
    const body = note.body ?? '';
    const count = countMatchesInText(body, query, options);
    if (!edit || !count) return { count };
    const next = edit.occurrenceIndex === undefined
      ? replaceInText(body, query, edit.replacement, options)
      : replaceMatchInText(body, query, edit.replacement, edit.occurrenceIndex, options);
    return next.replacements ? { count, update: { body: next.text } } : { count };
  }
  const doc = parseNoteBodyContent(note.bodyContent);
  if (!doc) return { count: 0 };

  let count = 0;
  let changed = false;
  function visit(parent: NoteJsonNode): void {
    const children = parent.content;
    if (!Array.isArray(children)) return;
    let run: NoteJsonNode[] = [];
    function flush() {
      if (!run.length) return;
      const matches = findTextMatchRanges(run.map(node => node.text).join(''), query, options);
      const selected = edit?.occurrenceIndex;
      const ranges = selected === undefined ? matches : matches.filter((_, index) => count + index === selected);
      count += matches.length;
      if (edit && ranges.length) {
        // A match may span formatting boundaries. Insert at its first character
        // and retain the original marks on each unaffected prefix and suffix.
        let offset = 0;
        let index = 0;
        for (const node of run) {
          const text = node.text!;
          const end = offset + text.length;
          let cursor = offset;
          let output = '';
          while (index < ranges.length && ranges[index]!.start < end) {
            const range = ranges[index]!;
            if (range.start >= offset) output += text.slice(cursor - offset, range.start - offset) + edit.replacement;
            cursor = range.end;
            if (cursor > end) break;
            index++;
          }
          node.text = output + text.slice(cursor - offset);
          offset = end;
        }
        changed = true;
      }
      run = [];
    }
    for (const child of children) {
      if (child.type === 'text' && typeof child.text === 'string' &&
          !child.marks?.some(mark => mark.type === latexCitation)) {
        run.push(child);
      } else {
        flush();
        if (child.type !== 'omiCitation' && child.type !== 'omiCrossReference') visit(child);
      }
    }
    flush();
    if (edit && changed) parent.content = children.filter(node => node.type !== 'text' || node.text !== '');
  }
  visit(doc);
  if (!changed) return { count };
  return { count, update: { body: noteBodyPlainText(doc), rich: { bodyContent: JSON.stringify(doc) } } };
}
