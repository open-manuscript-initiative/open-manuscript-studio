import { Mark } from '@tiptap/core';
import { displayMath, latexCitation } from '../../model/latexNoteContent';

// External keys and TeX math stay editable in place. The normal citation
// picker continues to own record-backed omiCitation nodes.
export const LatexNoteMarks = [displayMath, latexCitation].map(name => Mark.create({
  name,
  inclusive: false,
  excludes: '_',
  addAttributes() { return { index: { default: 0, rendered: false },
    ...(name === latexCitation && { omiLatexTargets: { default: null, rendered: false, parseHTML: () => null } }),
  }; },
  renderHTML() { return ['span', { 'data-omi-note-tex': name, dir: 'ltr' }, 0]; },
}));
