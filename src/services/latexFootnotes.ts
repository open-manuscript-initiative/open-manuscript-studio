import { isFootnoteNumber, nestedFootnote, maxFootnoteLevels } from '../model/footnoteNumbering';
import { noteBodyPlainText, parseNoteBodyContent, type NoteJsonNode } from '../model/noteRichText';
import { getNoteCustomMark, getNoteKind } from '../model/notes';
import { escapeLatexText, latexTextCommands } from './latexEscaping';
import type { OmiAnnotation } from '../types/omi';

export const maxBody = 16384;
export const maxNotes = 2000;
export const relativeMark = (index: number) => '\\numexpr\\value{footnote}+' + index + '\\relax';
export const stepNotes = (count: number) => count ? '\\addtocounter{footnote}{' + count + '}' : '';

function command(number: number | undefined, text: string) {
  return '\\footnote' + (number === undefined ? '' : '[' + number + ']') + '{' + text + '}';
}

// Keep the original nested syntax for source replay. In the linked article
// TeX drops inserts inside an insert. Emit the marks in place and defer all
// their texts until the outer footnote closes, in depth-first source order.
export function writeFootnote(note: OmiAnnotation) {
  const number = note.noteExplicitNumber;
  if (note.noteCitations?.length || getNoteCustomMark(note) || getNoteKind(note) !== 'footnote' ||
      (number !== undefined && !isFootnoteNumber(number)) || /[\r\n\0]/.test(note.body) || !note.body.trim()) return;
  const deferred: string[] = [];
  let automatic = 0;
  function body(content: NoteJsonNode[], level: number) {
    if (level > maxFootnoteLevels || !Array.isArray(content) || !content.length) throw Error('body');
    let original = '', linked = '';
    for (const child of content) {
      if (child.type === 'text' && !child.content && typeof child.text === 'string' && !/[\r\n\0]/.test(child.text)) {
        let run = escapeLatexText(child.text);
        const marks = new Set<string>();
        for (const mark of child.marks ?? []) {
          const name = mark.type && latexTextCommands.get(mark.type);
          if (!name || marks.has(name) || Object.values(mark.attrs ?? {}).some(v => v != null)) throw Error('mark');
          marks.add(name);
          run = '\\' + name + '{' + run + '}';
        }
        original += run;
        linked += run;
      } else {
        const fixed = child.attrs?.number;
        if (child.type !== nestedFootnote || child.marks?.length || !child.content || child.text !== undefined ||
            (fixed != null && !isFootnoteNumber(fixed)) || deferred.length >= maxNotes - 1) throw Error('child');
        const index = deferred.push('') - 1;
        const label = fixed ?? relativeMark(++automatic);
        const inner = body(child.content, level + 1);
        original += command(fixed ?? undefined, inner.original);
        linked += '\\footnotemark[' + label + ']';
        deferred[index] = '\\footnotetext[' + label + ']{' + inner.linked + '}';
      }
      if (original.length > maxBody) throw Error('body limit');
    }
    if (!original.trim()) throw Error('empty note');
    return { original, linked };
  }
  try {
    const rich = parseNoteBodyContent(note.bodyContent);
    if (note.bodyContent && (!rich || rich.content?.length !== 1 || rich.content[0]?.type !== 'paragraph')) return;
    const content = rich ? rich.content![0]!.content : [{ type: 'text', text: note.body }];
    if (!content) return;
    const result = body(content, 1);
    if (rich && noteBodyPlainText(rich) !== note.body.trim()) return;
    return { original: command(number, result.original), linked: command(number, result.linked) + deferred.join('') +
      stepNotes(automatic) };
  } catch { return; }
}

export function fallbackFootnote(note: OmiAnnotation) {
  return command(isFootnoteNumber(note.noteExplicitNumber) ? note.noteExplicitNumber : undefined, escapeLatexText(note.body));
}
