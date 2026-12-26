import { isHistoryTransaction } from '@tiptap/pm/history';
import type { Node } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { isPublicPublicationNote } from '../model/publicationAnnotations';
import type { OmiAnnotation } from '../types/omi';

// Bodies live in the manuscript, never in the inline atom or clipboard.
// History can put the same atom back without the original transaction meta.
// Keep its last public body only as long as that editor retains the atom.
export class InsertedNotes {
  private readonly removed = new WeakMap<Node, OmiAnnotation>();

  read(tr: Transaction, current: readonly OmiAnnotation[]): readonly OmiAnnotation[] {
    const inserted: OmiAnnotation[] | undefined = tr.getMeta('omiInsertedNotes');
    if (inserted) return inserted;
    if (!isHistoryTransaction(tr)) return [];
    const existing = new Map(current.map(note => [note.id, note]));
    const restored: OmiAnnotation[] = [];
    tr.before.descendants(node => {
      if (node.type.name !== 'omiNote') return;
      const note = existing.get(node.attrs.noteId);
      this.removed.delete(node);
      if (note && isPublicPublicationNote(note) && note.anchorId === node.attrs.anchorId) this.removed.set(node, note);
    });
    tr.doc.descendants(node => {
      const note = this.removed.get(node);
      if (note && !existing.has(note.id)) restored.push(note);
      this.removed.delete(node);
    });
    return restored;
  }
}
