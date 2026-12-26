import type { OmiAnnotation } from '../types/omi';
import type { NoteJsonNode } from './noteRichText';

// A literal LaTeX counter value. Never treat a stored number as TeX source.
export function isFootnoteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2147483647;
}

export const maxFootnoteLevels = 8;
export const nestedFootnote = 'omiNestedFootnote';

// Nested content belongs to the enclosing annotation, including its access
// policy and undo history. Only unnumbered children consume counter values.
export function automaticChildren(note: OmiAnnotation | undefined): number {
  if (!note?.bodyContent?.includes(nestedFootnote)) return 0;
  let root: NoteJsonNode;
  try { root = JSON.parse(note.bodyContent); } catch { return 0; }
  const stack = [root];
  let count = 0;
  while (stack.length) {
    const node = stack.pop();
    if (node?.type === nestedFootnote && node.attrs?.number == null) count++;
    if (Array.isArray(node?.content)) for (const child of node.content) stack.push(child);
  }
  return count;
}
