import { crossReferenceSource, type CrossIndex } from '../model/latexCrossReferences';
import { markedCitationSource, nativeCitationSource, type NoteBibliography } from '../model/latexNoteBibliography';
import { latexCitation, inlineMath, displayMath, noteMath } from '../model/latexNoteContent';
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
export function writeFootnote(note: OmiAnnotation, bibliography?: NoteBibliography, links?: CrossIndex) {
  const number = note.noteExplicitNumber;
  if (getNoteCustomMark(note) || getNoteKind(note) !== 'footnote' ||
      (number !== undefined && !isFootnoteNumber(number)) || /[\r\0]/.test(note.body) || !note.body.trim()) return;
  const pending = new Map((note.noteCitations ?? []).map(item => [item.id, item]));
  if (pending.size !== (note.noteCitations?.length ?? 0)) return;
  const deferred: string[] = [];
  let automatic = 0, expressions = 0;
  function body(content: NoteJsonNode[], level: number) {
    if (level > maxFootnoteLevels || !Array.isArray(content) || !content.length) throw Error('body');
    let original = '', linked = '';
    for (const child of content) {
      if (child.type === 'text' && !child.content && typeof child.text === 'string' && !/[\r\n\0]/.test(child.text)) {
        let run = escapeLatexText(child.text);
        const kind = child.marks?.[0]?.type;
        if (kind === inlineMath || kind === displayMath || kind === latexCitation) {
          if (child.marks?.length !== 1 || ++expressions > 256) throw Error('mark');
          if (kind === latexCitation) {
            const source = markedCitationSource(child, bibliography);
            if (!source) throw Error('citation');
            run = source;
          } else {
            if (!noteMath(child.text, kind === displayMath)) throw Error('math');
            run = kind === displayMath ? '\\[' + child.text + '\\]' : '\\(' + child.text + '\\)';
          }
        } else {
          const marks = new Set<string>();
          for (const mark of child.marks ?? []) {
            const name = mark.type && latexTextCommands.get(mark.type);
            if (!name || marks.has(name) || Object.values(mark.attrs ?? {}).some(v => v != null)) throw Error('mark');
            marks.add(name);
            run = '\\' + name + '{' + run + '}';
          }
        }
        original += run;
        linked += run;
      } else if (child.type === 'omiCrossReference' && child.attrs && !child.content && !child.text && !child.marks?.length) {
        if (!links || !note.targetBlockId || ++expressions > 256) throw Error('reference');
        const run = crossReferenceSource(child.attrs, note.targetBlockId, links);
        if (!run) throw Error('reference');
        original += crossReferenceSource(child.attrs, note.targetBlockId, links, true);
        linked += run;
      } else if (child.type === 'omiCitation' && !child.content && !child.text && !child.marks?.length) {
        const id = child.attrs?.citationId;
        const cluster = child.attrs?.citationIds;
        const citation = typeof id === 'string' && pending.get(id);
        const run = citation && nativeCitationSource(citation, bibliography);
        if (!citation || !run || ++expressions > 256 ||
            (cluster != null && (!Array.isArray(cluster) || cluster.length !== 1 || cluster[0] !== id))) throw Error('citation');
        pending.delete(citation.id);
        original += run;
        linked += run;
      } else if (child.type === 'hardBreak' && level > 1 && !child.marks?.length && !child.content &&
          !child.text && original && !original.endsWith('\n\n')) {
        // A nested footnote is inline in ProseMirror. Its hard breaks
        // represent paragraph boundaries inside the child, never the parent.
        original += '\n\n';
        linked += '\n\n';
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
    if (!original.trim() || original.endsWith('\n\n')) throw Error('empty note');
    return { original, linked };
  }
  try {
    const rich = parseNoteBodyContent(note.bodyContent);
    if (note.bodyContent && !rich) return;
    const paragraphs = rich ? rich.content : note.body.split(/\n+/).map(text => ({
      type: 'paragraph', content: [{ type: 'text', text }],
    }));
    if (!paragraphs?.length || paragraphs.length > maxBody / 2) return;
    const parts = paragraphs.map(paragraph => {
      if (paragraph.type !== 'paragraph' || !paragraph.content?.length) throw Error('paragraph');
      return body(paragraph.content, 1);
    });
    const result = { original: parts.map(part => part.original).join('\n\n'), linked: parts.map(part => part.linked).join('\n\n') };
    if (pending.size || result.original.length > maxBody) return;
    if (rich && noteBodyPlainText(rich) !== note.body.trim()) return;
    return { original: command(number, result.original), linked: command(number, result.linked) + deferred.join('') +
      stepNotes(automatic) };
  } catch { return; }
}

export function fallbackFootnote(note: OmiAnnotation) {
  return command(isFootnoteNumber(note.noteExplicitNumber) ? note.noteExplicitNumber : undefined, escapeLatexText(note.body));
}
